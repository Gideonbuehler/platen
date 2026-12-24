/**
 * Dates in a search, as people say them: "last summer", "june 2023", "two
 * years ago", "since 2020", "at christmas".
 *
 * Everything here works on the camera's wall-clock date, written YYYY-MM-DD,
 * because that is the day the person remembers. No time zones are involved:
 * the caller says what day it is where the person is.
 */

/** A word of the search, lowercase and without accents. */
export interface Token {
  word: string;
  /** Where it is in what was typed. */
  start: number;
  end: number;
}

export type DateSpan =
  /** From one day to another, both included; null for no limit on that side. */
  | { yearly: false; from: string | null; to: string | null }
  /** The same days every year, as MM-DD. `from` after `to` runs over New Year. */
  | { yearly: true; from: string; to: string };

export interface DateMatch {
  /** How many tokens it took, the "in" or "from" before it included. */
  length: number;
  span: DateSpan;
  label: string;
  /** Said with a word or number that only makes sense for a date ("in may", "may 2023"). */
  certain: boolean;
}

export interface DateContext {
  /** Today where the person is, YYYY-MM-DD. */
  today: string;
  /** Their photos are mostly from south of the equator, so summer is in December. */
  southern: boolean;
  /** Whether the name of someone in their library starts at this word. */
  isName?: (index: number) => boolean;
}

const DAY_MS = 86_400_000;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_WORDS = new Map<string, number>(
  MONTHS.flatMap((name, i) => [
    [name.toLowerCase(), i + 1] as const,
    [name.slice(0, 3).toLowerCase(), i + 1] as const,
  ]),
);
MONTH_WORDS.set('sept', 9);
/** Also ordinary words (or names), so on their own they are not taken for a month. */
const DOUBTFUL_MONTHS = new Set(['may', 'march', 'mar', 'jan', 'dec', 'august']);

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const NUMBER_WORDS = new Map<string, number>([
  ['a', 1], ['an', 1], ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6],
  ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10], ['eleven', 11], ['twelve', 12],
]);

/** The words that lead into a date and mean nothing without it. */
const LEAD_IN = new Set(['in', 'on', 'at', 'from', 'during', 'over', 'around', 'of', 'the', 'back']);

type Unit = 'day' | 'week' | 'weekend' | 'month' | 'year';
const UNITS = new Map<string, Unit>([
  ['day', 'day'], ['days', 'day'], ['week', 'week'], ['weeks', 'week'], ['weekend', 'weekend'],
  ['month', 'month'], ['months', 'month'], ['year', 'year'], ['years', 'year'],
]);

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');
const iso = (year: number, month: number, day: number): string => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
const toMs = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const fromMs = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const addDays = (date: string, days: number): string => fromMs(toMs(date) + days * DAY_MS);
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
const yearOf = (date: string): number => Number(date.slice(0, 4));
const monthOf = (date: string): number => Number(date.slice(5, 7));
const dayOf = (date: string): number => Number(date.slice(8, 10));
/** 0 for Monday, 6 for Sunday. */
const weekdayOf = (date: string): number => (new Date(toMs(date)).getUTCDay() + 6) % 7;

/** The same day some months away, or the last of the month where there is none (31 June). */
function addMonths(date: string, months: number): string {
  const index = yearOf(date) * 12 + (monthOf(date) - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return iso(year, month, Math.min(dayOf(date), daysIn(year, month)));
}

interface Days {
  from: string;
  to: string;
  label: string;
}

const yearDays = (year: number): Days => ({ from: iso(year, 1, 1), to: iso(year, 12, 31), label: String(year) });

const monthDays = (year: number, month: number): Days => ({
  from: iso(year, month, 1),
  to: iso(year, month, daysIn(year, month)),
  label: `${MONTHS[month - 1]} ${year}`,
});

const oneDay = (date: string): Days => ({
  from: date,
  to: date,
  label: `${MONTHS[monthOf(date) - 1]} ${dayOf(date)}, ${yearOf(date)}`,
});

/** Something that comes round every year: a season, a month, a holiday, a day. */
interface Yearly {
  /** As it reads after "Any". */
  name: string;
  from: string;
  to: string;
  /** The one that starts in this year. */
  in: (year: number) => Days;
}

const SEASON_STARTS: Record<string, number> = { spring: 3, summer: 6, autumn: 9, fall: 9, winter: 12 };

function season(word: string, southern: boolean): Yearly | null {
  const northern = SEASON_STARTS[word];
  if (northern === undefined) return null;
  const start = southern ? ((northern + 5) % 12) + 1 : northern;
  const end = ((start + 1) % 12) + 1;
  const name = word[0]!.toUpperCase() + word.slice(1);
  return {
    name: word,
    from: `${pad(start)}-01`,
    to: `${pad(end)}-${end === 2 ? 29 : daysIn(2001, end)}`,
    in: (year) => {
      const endYear = end < start ? year + 1 : year;
      return {
        from: iso(year, start, 1),
        to: iso(endYear, end, daysIn(endYear, end)),
        label: endYear === year ? `${name} ${year}` : `${name} ${year}–${pad(endYear % 100)}`,
      };
    },
  };
}

const month = (n: number): Yearly => ({
  name: MONTHS[n - 1]!,
  from: `${pad(n)}-01`,
  to: `${pad(n)}-${n === 2 ? 29 : daysIn(2001, n)}`,
  in: (year) => monthDays(year, n),
});

/** Null for a day the month does not have. 29 February stays possible. */
function dayOfYear(m: number, d: number): Yearly | null {
  if (d < 1 || d > daysIn(2000, m)) return null;
  return {
    name: `${MONTHS[m - 1]} ${d}`,
    from: `${pad(m)}-${pad(d)}`,
    to: `${pad(m)}-${pad(d)}`,
    in: (year) => oneDay(iso(year, m, Math.min(d, daysIn(year, m)))),
  };
}

function thanksgiving(year: number): string {
  const first = weekdayOf(iso(year, 11, 1));
  return iso(year, 11, 1 + ((3 - first + 7) % 7) + 21);
}

const holiday = (name: string, from: string, to: string): Yearly => ({
  name,
  from,
  to,
  in: (year) => ({ from: `${year}-${from}`, to: `${to < from ? year + 1 : year}-${to}`, label: `${name} ${year}` }),
});

/** By the words that say it, longest first. */
const HOLIDAYS: { words: string[]; day: Yearly }[] = [
  { words: ['new', "year's", 'eve'], day: holiday("New Year's Eve", '12-31', '01-01') },
  { words: ['new', 'years', 'eve'], day: holiday("New Year's Eve", '12-31', '01-01') },
  { words: ['christmas'], day: holiday('Christmas', '12-24', '12-26') },
  { words: ['xmas'], day: holiday('Christmas', '12-24', '12-26') },
  { words: ['halloween'], day: holiday('Halloween', '10-31', '10-31') },
  {
    words: ['thanksgiving'],
    day: {
      name: 'Thanksgiving',
      // The days it can fall on; one year's is worked out below.
      from: '11-22',
      to: '11-28',
      in: (year) => ({ from: thanksgiving(year), to: thanksgiving(year), label: `Thanksgiving ${year}` }),
    },
  },
];

const wordAt = (tokens: Token[], i: number): string => tokens[i]?.word ?? '';

/** A year someone could have photos from, up to this one. */
function yearAt(tokens: Token[], i: number, today: string): number | null {
  const word = wordAt(tokens, i);
  if (!/^(19|20)\d\d$/.test(word)) return null;
  const year = Number(word);
  return year <= yearOf(today) ? year : null;
}

function dayNumberAt(tokens: Token[], i: number): number | null {
  const found = /^(\d{1,2})(st|nd|rd|th)?$/.exec(wordAt(tokens, i));
  const day = found ? Number(found[1]) : 0;
  return day >= 1 && day <= 31 ? day : null;
}

/** The latest one that has started, or with `over`, the latest that has ended. */
function latest(yearly: Yearly, today: string, over: boolean): Days {
  for (let year = yearOf(today); ; year--) {
    const days = yearly.in(year);
    if (over ? days.to < today : days.from <= today) return days;
  }
}

/**
 * How sure it is that a season, month or holiday without a year is a date:
 * `day` always is ("june 5"); `month` is unless someone has that name; `word`
 * is only with something around it to say so, or as the whole search; and a
 * `holiday` as the whole search is still a look, not a day.
 */
type Reading = 'day' | 'month' | 'word' | 'holiday';

interface YearlyFound {
  next: number;
  yearly: Yearly;
  reading: Reading;
}

type Found = { next: number; days: Days } | YearlyFound;

/** A season, month, holiday or day of the year, without the year. */
function yearlyAt(tokens: Token[], i: number, ctx: DateContext): YearlyFound | null {
  for (const { words, day } of HOLIDAYS) {
    if (words.every((word, k) => wordAt(tokens, i + k) === word)) {
      return { next: i + words.length, yearly: day, reading: 'holiday' };
    }
  }

  const inSeason = season(wordAt(tokens, i), ctx.southern);
  if (inSeason) return { next: i + 1, yearly: inSeason, reading: 'word' };

  const m = MONTH_WORDS.get(wordAt(tokens, i));
  if (m !== undefined) {
    const day = dayNumberAt(tokens, i + 1);
    const exact = day === null ? null : dayOfYear(m, day);
    if (exact) return { next: i + 2, yearly: exact, reading: 'day' };
    return { next: i + 1, yearly: month(m), reading: DOUBTFUL_MONTHS.has(wordAt(tokens, i)) ? 'word' : 'month' };
  }

  // "5 june", "5th of june"
  const day = dayNumberAt(tokens, i);
  if (day !== null) {
    const at = wordAt(tokens, i + 1) === 'of' ? i + 2 : i + 1;
    const monthNumber = MONTH_WORDS.get(wordAt(tokens, at));
    const exact = monthNumber === undefined ? null : dayOfYear(monthNumber, day);
    if (exact) return { next: at + 1, yearly: exact, reading: 'day' };
  }
  return null;
}

/** The calendar day, week, month or year some way back. */
function unitsAgo(count: number, unit: Unit, today: string): Days {
  if (unit === 'year') return yearDays(yearOf(today) - count);
  if (unit === 'month') {
    const then = addMonths(`${today.slice(0, 7)}-01`, -count);
    return monthDays(yearOf(then), monthOf(then));
  }
  if (unit === 'day') return oneDay(addDays(today, -count));
  const monday = addDays(today, -weekdayOf(today) - 7 * count);
  const ago = count === 0 ? 'This' : count === 1 ? 'Last' : `${count} weeks ago`;
  if (unit === 'weekend') {
    return { from: addDays(monday, 5), to: addDays(monday, 6), label: count > 1 ? `Weekend ${ago}` : `${ago} weekend` };
  }
  return { from: monday, to: addDays(monday, 6), label: count > 1 ? ago : `${ago} week` };
}

function lastOrThis(tokens: Token[], i: number, ctx: DateContext): Found | null {
  const { today } = ctx;
  const which = wordAt(tokens, i);
  if (which !== 'last' && which !== 'this' && which !== 'past') return null;

  // "last 3 months", "past year": counted back from today.
  const count = countAt(tokens, i + 1);
  const rolling = count === null ? undefined : UNITS.get(wordAt(tokens, i + 2));
  if (which !== 'this' && count !== null && rolling && rolling !== 'weekend') {
    return { next: i + 3, days: past(count, rolling, today) };
  }

  const unit = UNITS.get(wordAt(tokens, i + 1));
  if (unit && unit !== 'day') {
    if (which === 'past') return unit === 'weekend' ? null : { next: i + 2, days: past(1, unit, today) };
    let ago = which === 'last' ? 1 : 0;
    if (unit === 'weekend') {
      // Photos are in the past: early in the week, "this weekend" is the one just gone.
      const weekday = weekdayOf(today);
      if (which === 'this' && weekday < 5) ago = 1;
      const days = unitsAgo(ago, unit, today);
      return { next: i + 2, days: { ...days, label: which === 'this' ? 'This weekend' : 'Last weekend' } };
    }
    return { next: i + 2, days: unitsAgo(ago, unit, today) };
  }
  if (which === 'past') return null;

  const weekday = WEEKDAYS.indexOf(wordAt(tokens, i + 1));
  if (weekday >= 0) return { next: i + 2, days: latestWeekday(weekday, today, which === 'last') };

  const yearly = yearlyAt(tokens, i + 1, ctx);
  if (yearly) return { next: yearly.next, days: latest(yearly.yearly, today, which === 'last') };
  return null;
}

function latestWeekday(weekday: number, today: string, notToday: boolean): Days {
  let back = (weekdayOf(today) - weekday + 7) % 7;
  if (back === 0 && notToday) back = 7;
  return oneDay(addDays(today, -back));
}

function countAt(tokens: Token[], i: number): number | null {
  const word = wordAt(tokens, i);
  const count = /^\d{1,3}$/.test(word) ? Number(word) : NUMBER_WORDS.get(word);
  return count !== undefined && count > 0 ? count : null;
}

/** The stretch of time that ends today. */
function past(count: number, unit: Unit, today: string): Days {
  const from =
    unit === 'day' ? addDays(today, -count)
    : unit === 'week' ? addDays(today, -7 * count)
    : addMonths(today, unit === 'year' ? -12 * count : -count);
  return { from, to: today, label: count === 1 ? `Past ${unit}` : `Past ${count} ${unit}s` };
}

/** One date, without any words around it. */
function dateAt(tokens: Token[], i: number, ctx: DateContext): Found | null {
  const { today } = ctx;
  const word = wordAt(tokens, i);

  if (word === 'today') return { next: i + 1, days: { ...oneDay(today), label: 'Today' } };
  if (word === 'yesterday') {
    return { next: i + 1, days: { ...oneDay(addDays(today, -1)), label: 'Yesterday' } };
  }

  const exact = /^((?:19|20)\d\d)-(\d\d)(?:-(\d\d))?$/.exec(word);
  if (exact) {
    const [y, m, d] = [Number(exact[1]), Number(exact[2]), exact[3] === undefined ? null : Number(exact[3])];
    if (m < 1 || m > 12 || (d !== null && (d < 1 || d > daysIn(y, m)))) return null;
    return { next: i + 1, days: d === null ? monthDays(y, m) : oneDay(iso(y, m, d)) };
  }

  const decade = /^((?:19|20)\d)0s$/.exec(word);
  if (decade) {
    const start = Number(decade[1]) * 10;
    return { next: i + 1, days: { from: iso(start, 1, 1), to: iso(start + 9, 12, 31), label: `${start}s` } };
  }

  const relative = lastOrThis(tokens, i, ctx);
  if (relative) return relative;

  // "two years ago"
  const count = countAt(tokens, i);
  const unit = count === null ? undefined : UNITS.get(wordAt(tokens, i + 1));
  if (count !== null && unit && unit !== 'weekend' && wordAt(tokens, i + 2) === 'ago') {
    return { next: i + 3, days: unitsAgo(count, unit, today) };
  }

  const yearly = yearlyAt(tokens, i, ctx);
  if (yearly) {
    // "summer 2023", "summer of 2023", "christmas in 2022"
    const joined = ['of', 'in'].includes(wordAt(tokens, yearly.next)) ? yearly.next + 1 : yearly.next;
    const year = yearAt(tokens, joined, today);
    if (year !== null) return { next: joined + 1, days: yearly.yearly.in(year) };
    return yearly;
  }

  const year = yearAt(tokens, i, today);
  if (year !== null) return { next: i + 1, days: yearDays(year) };
  return null;
}

/** The days a date stands for, picking the latest one of what comes round every year. */
const daysOf = (found: Found, today: string): Days =>
  'days' in found ? found.days : latest(found.yearly, today, false);

/** "since 2020", "before june 2023", "between 2019 and 2021", "2019 to 2021". */
function rangeAt(tokens: Token[], i: number, ctx: DateContext): DateMatch | null {
  const word = wordAt(tokens, i);
  const done = (next: number, from: string | null, to: string | null, label: string): DateMatch => ({
    length: next - i,
    span: { yearly: false, from, to },
    label,
    certain: true,
  });

  if (['since', 'before', 'until', 'till', 'after'].includes(word)) {
    const found = dateAt(tokens, wordAt(tokens, i + 1) === 'the' ? i + 2 : i + 1, ctx);
    if (!found) return null;
    const days = daysOf(found, ctx.today);
    if (word === 'since') return done(found.next, days.from, null, `Since ${days.label}`);
    if (word === 'after') return done(found.next, addDays(days.to, 1), null, `After ${days.label}`);
    if (word === 'before') return done(found.next, null, addDays(days.from, -1), `Before ${days.label}`);
    return done(found.next, null, days.to, `Until ${days.label}`);
  }

  const opened = word === 'between' || word === 'from';
  const first = dateAt(tokens, opened ? i + 1 : i, ctx);
  if (!first) return null;
  const joiner = wordAt(tokens, first.next);
  if (joiner !== 'to' && joiner !== 'until' && !(joiner === 'and' && word === 'between')) return null;
  const second = dateAt(tokens, first.next + 1, ctx);
  if (!second) return null;

  const end = daysOf(second, ctx.today);
  let start = daysOf(first, ctx.today);
  // "june to august 2023": the year said once is meant for both.
  if ('yearly' in first && 'days' in second) {
    start = first.yearly.in(yearOf(end.from));
    if (start.from > end.to) start = first.yearly.in(yearOf(end.from) - 1);
  }
  if (start.from > end.to) return null;
  return done(second.next, start.from, end.to, `${start.label} – ${end.label}`);
}

/** Small words that can follow a date without being what the photo shows. */
const AFTER = new Set(['with', 'and', 'or', 'at', 'in', 'on', 'by', 'of', 'near', 'without', 'photos', 'pictures', 'videos']);

/**
 * The date that starts at this word, if one does.
 *
 * Seasons, holidays and the months that are also ordinary words need something
 * that makes them a date: "in summer" and "summer 2023" are one, while "summer
 * dress" and "in christmas pyjamas" are left for what the photo shows.
 */
export function matchDate(tokens: Token[], i: number, ctx: DateContext): DateMatch | null {
  const range = rangeAt(tokens, i, ctx);
  if (range) return range;

  let at = i;
  while (LEAD_IN.has(wordAt(tokens, at))) at++;
  const ledIn = tokens.slice(i, at).some((token) => !['the', 'of', 'back'].includes(token.word));

  if (at > i) {
    const inner = rangeAt(tokens, at, ctx);
    if (inner) return { ...inner, length: inner.length + (at - i) };
  }

  const weekday = WEEKDAYS.indexOf(wordAt(tokens, at));
  if (weekday >= 0) {
    if (!ledIn) return null;
    const { from, to, label } = latestWeekday(weekday, ctx.today, false);
    return { length: at + 1 - i, span: { yearly: false, from, to }, label, certain: true };
  }

  const found = dateAt(tokens, at, ctx);
  if (!found) return null;
  const length = found.next - i;
  if ('days' in found) {
    const { from, to, label } = found.days;
    return { length, span: { yearly: false, from, to }, label, certain: true };
  }

  const { yearly, reading, next } = found;
  const ended = next === tokens.length || AFTER.has(wordAt(tokens, next)) || (ctx.isName?.(next) ?? false);
  const said = ledIn && (ended || reading === 'day' || reading === 'month');
  const whole = i === 0 && next === tokens.length && reading !== 'holiday';
  if (!said && !whole && reading !== 'day' && reading !== 'month') return null;
  return {
    length,
    span: { yearly: true, from: yearly.from, to: yearly.to },
    label: `Any ${yearly.name}`,
    certain: said || reading === 'day',
  };
}
