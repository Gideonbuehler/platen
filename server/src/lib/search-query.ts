/**
 * Takes a search apart: "Sam at the beach in Spain last summer" is a person, a
 * place, a date, and "beach", which is left for what the photo shows.
 *
 * Only what is certain enough is taken. Every filter keeps the words it came
 * from, so the person can say one was not meant that way (a "rose" that is a
 * flower) and have those words searched for as they are.
 */
import { matchDate, type DateContext, type DateSpan, type Token } from './search-dates.js';

export interface KnownPerson {
  id: string;
  name: string;
}

export interface KnownGroup {
  id: string;
  name: string;
}

/** One of the things a place in their library can be called (see lib/places.ts). */
export interface KnownPlace {
  /** Which place: several can share a name, and a country has many. */
  id: number;
  words: string[];
  label: string;
  /** Needs more than the word itself to be taken for the place. */
  doubtful: boolean;
}

export type QueryFilter = {
  /** The words it came from, as typed. */
  source: string;
  label: string;
} & (
  | { kind: 'person'; /** Any of these: two people can share a first name. */ personIds: string[]; without: boolean }
  | { kind: 'group'; groupId: string; without: boolean }
  | { kind: 'place'; /** Any of these. */ placeIds: number[]; without: boolean }
  | { kind: 'date'; span: DateSpan }
  | { kind: 'video' }
);

export interface ParsedQuery {
  filters: QueryFilter[];
  /** What is left to look for in the photos; empty when the filters said it all. */
  text: string;
}

export interface QueryContext extends Omit<DateContext, 'isName'> {
  people: KnownPerson[];
  groups: KnownGroup[];
  /** Only the places they have photos from, so that few words can be mistaken for one. */
  places?: KnownPlace[];
  /** Words the person said to take as they are, as a filter's `source` had them. */
  literal?: string[];
}

/** Lowercase and without accents, so "zoe" finds Zoë. */
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Dates with dashes stay whole, and so do file names ("IMG_2023.jpg" has no
 * year in it). A dash between two numbers means "to".
 */
const TOKEN = /\b\d{4}-\d{2}(?:-\d{2})?\b(?!-)|(?<=\d\s?)[-–—](?=\s?\d)|[\p{L}\p{N}\p{M}_]+(?:['’.][\p{L}\p{N}\p{M}_]+)*/gu;

export function tokenize(text: string): Token[] {
  return [...text.matchAll(TOKEN)].map((match) => {
    const word = fold(match[0]).replace(/’/g, "'");
    return {
      word: /^[-–—]$/.test(word) ? 'to' : word,
      start: match.index,
      end: match.index + match[0].length,
    };
  });
}

/** "sam's" is about Sam. */
const bare = (word: string): string => word.replace(/'s$/, '');

/** Say nothing about the photo, so a name or a remainder made only of these is none. */
const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'at', 'around', 'by', 'during', 'for', 'from', 'i', 'in', 'is', 'me', 'my', 'of', 'on',
  'or', 'our', 'over', 'the', 'to', 'us', 'we', 'when', 'where', 'with',
]);
/** The same, for what people call the things they are looking for. */
const PHOTO_WORDS = new Set(['photo', 'photos', 'picture', 'pictures', 'pic', 'pics', 'image', 'images', 'show', 'find', 'all']);
/** Lead into a person, and go with them. */
const BEFORE_NAME = new Set(['with', 'of', 'and', 'or', 'for', 'by']);
const WITHOUT = new Set(['without', 'except', 'not']);
/** Lead into a place, and go with it. */
const BEFORE_PLACE = new Set(['in', 'near', 'around', 'to', 'visiting', 'at', 'from', 'of', 'and', 'or', 'the']);
/** Of those, the ones that say it is a place and not a person or a thing. */
const SURELY_PLACE = new Set(['in', 'near', 'around', 'to', 'visiting']);
/** Add nothing once the place is known: "trip to Paris". */
const TRIP_WORDS = new Set(['trip', 'trips', 'visit', 'vacation', 'holiday', 'holidays', 'travel', 'travels']);

interface Named {
  /** How many words of the search say it. */
  length: number;
  ids: string[];
  names: string[];
}

interface NameEntry {
  id: string;
  name: string;
  words: string[];
}

const nameEntries = (list: { id: string; name: string }[]): NameEntry[] =>
  list
    .map(({ id, name }) => ({ id, name, words: tokenize(name).map((token) => token.word) }))
    .filter((entry) => entry.words.length > 0);

/**
 * Who is named from this word on: by their whole name or how it starts, as
 * many words of it as fit. "Sam" is every Sam, "Sam Smith" only the one. A
 * last name alone is not enough: too many are things a photo can show.
 */
function nameAt(tokens: Token[], i: number, entries: NameEntry[], partly: boolean): Named | null {
  let best: Named | null = null;
  for (const { id, name, words } of entries) {
    let length = 0;
    while (length < words.length && i + length < tokens.length) {
      const said = tokens[i + length]!.word;
      if (said !== words[length] && bare(said) !== words[length]) break;
      length++;
    }
    if (length === 0 || (length < words.length && !partly)) continue;
    // A name made of small words is a coincidence, except for whoever is "Me".
    const says = words.slice(0, length);
    if (says.every((word) => SMALL_WORDS.has(word) || PHOTO_WORDS.has(word)) && words.join(' ') !== 'me') continue;

    if (!best || length > best.length) best = { length, ids: [id], names: [name] };
    else if (length === best.length) {
      best.ids.push(id);
      best.names.push(name);
    }
  }
  return best;
}

interface Placed {
  length: number;
  ids: Set<number>;
  labels: Set<string>;
  doubtful: boolean;
}

/** The places called what the search says from this word on, by the longest name that fits. */
function placesAt(tokens: Token[], i: number, places: KnownPlace[]): Placed | null {
  let best: Placed | null = null;
  for (const { id, words, label, doubtful } of places) {
    if (words.length < (best?.length ?? 1) || i + words.length > tokens.length) continue;
    const last = words.length - 1;
    const said = words.every((word, k) => {
      const typed = tokens[i + k]!.word;
      return typed === word || (k === last && bare(typed) === word);
    });
    if (!said || (words.length === 1 && SMALL_WORDS.has(words[0]!) && words[0] !== 'us')) continue;
    if (!best || words.length > best.length) best = { length: words.length, ids: new Set(), labels: new Set(), doubtful: true };
    best.ids.add(id);
    best.labels.add(label);
    best.doubtful &&= doubtful;
  }
  return best;
}

/** "videos", or "video" where it is what is looked for ("video of Sam") and not what is shown ("video game"). */
function isVideoWord(tokens: Token[], i: number): boolean {
  const { word } = tokens[i]!;
  if (word === 'videos') return true;
  return word === 'video' && (i === tokens.length - 1 || SMALL_WORDS.has(tokens[i + 1]!.word));
}

/** Marks the words the person asked to be left alone. */
function literalTokens(tokens: Token[], literal: string[]): Set<number> {
  const left = new Set<number>();
  for (const phrase of literal) {
    const words = tokenize(phrase).map((token) => token.word);
    if (words.length === 0) continue;
    for (let i = 0; i + words.length <= tokens.length; i++) {
      if (words.every((word, k) => tokens[i + k]!.word === word)) words.forEach((_, k) => left.add(i + k));
    }
  }
  return left;
}

export function parseQuery(query: string, ctx: QueryContext): ParsedQuery {
  const tokens = tokenize(query);
  const people = nameEntries(ctx.people);
  const groups = nameEntries(ctx.groups);
  const places = ctx.places ?? [];
  const literal = literalTokens(tokens, ctx.literal ?? []);
  const isFree = (from: number, length: number): boolean => {
    for (let k = from; k < from + length; k++) if (literal.has(k)) return false;
    return true;
  };

  const namedAt = (i: number): (Named & { kind: 'person' | 'group' }) | null => {
    const person = nameAt(tokens, i, people, true);
    const group = nameAt(tokens, i, groups, false);
    const best = group && (!person || group.length > person.length) ? { ...group, kind: 'group' as const } : person && { ...person, kind: 'person' as const };
    return best && isFree(i, best.length) ? best : null;
  };
  const dates: DateContext = { today: ctx.today, southern: ctx.southern, isName: (i) => namedAt(i) !== null };

  /** Whether a word that is also an ordinary one is meant as the place. */
  const meansPlace = (at: number, found: Placed, led: boolean): boolean => {
    // Written as a name. A phone does that to the first word by itself.
    const typed = query.slice(tokens[at]!.start, tokens[at]!.end);
    if (typed.length <= 2 ? typed === typed.toUpperCase() : at > 0 && /^\p{Lu}/u.test(typed)) return true;
    // "Nice, France"
    const next = at + found.length;
    const within = placesAt(tokens, next, places);
    if (within && [...within.ids].some((id) => found.ids.has(id))) return true;
    // "in nice", but not "in nice clothes".
    const ends = next >= tokens.length || SMALL_WORDS.has(tokens[next]!.word) || matchDate(tokens, next, dates) !== null;
    return led && (ends || namedAt(next) !== null);
  };

  /** The place said from this word on, after the words that lead into it. */
  const placeFrom = (i: number): (Placed & { at: number; without: boolean; or: boolean; and: boolean }) | null => {
    const before = new Set<string>();
    for (let at = i; at < tokens.length; at++) {
      const { word } = tokens[at]!;
      const led = [...before].some((lead) => SURELY_PLACE.has(lead));
      const found = placesAt(tokens, at, places);
      if (found && isFree(at, found.length) && (!found.doubtful || meansPlace(at, found, led))) {
        // Someone called Paris, unless it says "in Paris".
        const who = namedAt(at);
        if (who && !led && who.length >= found.length) return null;
        const without = [...before].some((lead) => WITHOUT.has(lead));
        return { ...found, at, without, or: before.has('or'), and: before.has('and') };
      }
      if (!BEFORE_PLACE.has(word) && !WITHOUT.has(word)) return null;
      before.add(word);
    }
    return null;
  };

  const filters: QueryFilter[] = [];
  /** The words nothing has taken. */
  const rest: Token[] = [];
  /** The filter the last word went to, while nothing else has come between. */
  let previous: QueryFilter | null = null;
  /** Where that filter's words start in the search. */
  let previousStart = 0;

  for (let i = 0; i < tokens.length; ) {
    if (literal.has(i)) {
      rest.push(tokens[i++]!);
      previous = null;
      continue;
    }

    // Skips the words that lead into a name: they belong to it, if one follows.
    let at = i;
    let without = false;
    let or = false;
    while (at < tokens.length && (BEFORE_NAME.has(tokens[at]!.word) || WITHOUT.has(tokens[at]!.word))) {
      without ||= WITHOUT.has(tokens[at]!.word);
      or ||= tokens[at]!.word === 'or';
      at++;
    }
    const named = namedAt(at);
    const date = matchDate(tokens, i, dates);
    const place = placeFrom(i);

    // "may 2023" and "in june" are dates even to someone who knows a May and a June.
    if (date && isFree(i, date.length) && (date.certain || (!named && !place))) {
      previous = {
        kind: 'date',
        source: query.slice(tokens[i]!.start, tokens[i + date.length - 1]!.end),
        label: date.label,
        span: date.span,
      };
      filters.push(previous);
      previousStart = tokens[i]!.start;
      i += date.length;
      continue;
    }

    if (place) {
      const end = tokens[place.at + place.length - 1]!.end;
      const source = query.slice(tokens[place.at]!.start, end);
      const label = place.labels.size === 1 ? [...place.labels][0]! : asName(source);
      const shared = previous?.kind === 'place' ? previous.placeIds.filter((id) => place.ids.has(id)) : [];
      if (previous?.kind === 'place' && place.or && !place.without && !previous.without) {
        previous.placeIds = [...new Set([...previous.placeIds, ...place.ids])];
        previous.label += ` or ${label}`;
        previous.source = query.slice(previousStart, end);
      } else if (previous?.kind === 'place' && shared.length > 0 && !place.or && !place.and && !place.without) {
        // "Portland, Oregon": the one says which of the other.
        previous.placeIds = shared;
        previous.label += `, ${label}`;
        previous.source = query.slice(previousStart, end);
      } else {
        const { without } = place;
        previous = { kind: 'place', source, label: `${without ? 'Without ' : ''}${label}`, placeIds: [...place.ids], without };
        filters.push(previous);
        previousStart = tokens[place.at]!.start;
      }
      i = place.at + place.length;
      continue;
    }

    if (named) {
      const source = query.slice(tokens[at]!.start, tokens[at + named.length - 1]!.end);
      // "Sam or Anna": either will do, so they are one filter.
      if (or && !without && named.kind === 'person' && previous?.kind === 'person' && !previous.without) {
        previous.personIds.push(...named.ids);
        previous.label += ` or ${labelFor(named, source)}`;
        previous.source = query.slice(previousStart, tokens[at + named.length - 1]!.end);
      } else {
        const label = `${without ? 'Without ' : ''}${labelFor(named, source)}`;
        previous =
          named.kind === 'person'
            ? { kind: 'person', source, label, personIds: named.ids, without }
            : { kind: 'group', source, label, groupId: named.ids[0]!, without };
        filters.push(previous);
        previousStart = tokens[at]!.start;
      }
      i = at + named.length;
      continue;
    }

    if (isVideoWord(tokens, i)) {
      previous = { kind: 'video', source: query.slice(tokens[i]!.start, tokens[i]!.end), label: 'Videos' };
      if (!filters.some((filter) => filter.kind === 'video')) filters.push(previous);
      i++;
      continue;
    }

    rest.push(tokens[i++]!);
    previous = null;
  }

  // Nothing taken: search for exactly what was typed, as always.
  if (filters.length === 0) return { filters, text: query.trim() };
  const saysTrip = filters.some((filter) => filter.kind === 'place') && rest.every((token) => isIdle(token) || TRIP_WORDS.has(token.word));
  return { filters, text: saysTrip ? '' : leftover(query, rest) };
}

/** Their name as it is written in the library, or what was typed when it fits several people. */
function labelFor(named: Named, source: string): string {
  if (named.names.length === 1) return named.names[0]!;
  return asName(source);
}

function asName(source: string): string {
  const typed = source.replace(/['’]s$/i, '');
  return typed[0]!.toUpperCase() + typed.slice(1);
}

/** Says nothing by itself. */
const isIdle = ({ word }: Token): boolean => SMALL_WORDS.has(word) || PHOTO_WORDS.has(word) || WITHOUT.has(word);

/** The words left over, less the ones at either end that say nothing by themselves. */
function leftover(query: string, rest: Token[]): string {
  let from = 0;
  let to = rest.length;
  while (from < to && isIdle(rest[from]!)) from++;
  while (to > from && isIdle(rest[to - 1]!)) to--;
  return rest
    .slice(from, to)
    .map((token) => query.slice(token.start, token.end))
    .join(' ');
}
