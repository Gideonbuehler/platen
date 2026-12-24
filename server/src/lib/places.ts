/**
 * Which city, state and country a photo was taken in, and what people call
 * those places when they search.
 *
 * Worked out here, from a list of the world's towns that comes with the server
 * (server/places), rather than by asking a map service: where someone's photos
 * were taken is nobody else's business.
 *
 * The list has a point for each place, not its borders, so a city is taken to
 * be a circle as large as its population needs. Going by the nearest point
 * alone would put the Eiffel Tower in a suburb whose town hall is closer.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { tokenize } from './search-query.js';

export const PLACES_FILE = fileURLToPath(new URL('../../places/cities.tsv.gz', import.meta.url));

export interface Place {
  /** Null out in the country, too far from any town to say it was taken there. */
  city: string | null;
  /** Only for countries where people say it: the US, Canada, Australia and the UK. */
  state: string | null;
  country: string | null;
}

/** Something a place can be called. */
export interface PlaceName {
  /** As lib/search-query.ts takes a search apart. */
  words: string[];
  /** The name to show for it. */
  label: string;
  /**
   * Also an ordinary word (Nice, Bath), or only its name in another language,
   * any of which could be a word here (Cholet is "Sole" in one): it takes
   * more than the word itself to mean the place.
   */
  doubtful: boolean;
}

const EARTH_KM = 6371;
/** Of a typical large city, suburbs and parks included. */
const PEOPLE_PER_KM2 = 4000;

/** Past the edge of a city, but still near enough to be there. */
const CITY_REACH_KM = 15;
/** The state and country of the nearest town are safe to go by. */
const REGION_REACH_KM = 50;
/**
 * Beyond that only if any other state or country is a good deal further away,
 * and past this it is open sea.
 */
const REMOTE_REACH_KM = 400;
const CLEARLY_FURTHER = 1.25;

export const cityRadiusKm = (population: number): number => Math.max(1, Math.sqrt(population / (PEOPLE_PER_KM2 * Math.PI)));

type Vector = [number, number, number];

function toVector(lat: number, lng: number): Vector {
  const [phi, lambda] = [(lat * Math.PI) / 180, (lng * Math.PI) / 180];
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

/** Straight through the earth, which at the distances that matter here is the same thing. */
const chordKm = (dot: number): number => EARTH_KM * Math.sqrt(Math.max(0, 2 - 2 * dot));

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const [p, q] = [toVector(a.lat, a.lng), toVector(b.lat, b.lng)];
  return chordKm(p[0] * q[0] + p[1] * q[1] + p[2] * q[2]);
}

interface City {
  name: string;
  state: string | null;
  country: string;
  /** The larger city it has grown together with, in the same state. */
  partOf: string | null;
  /** Another way to write the name. */
  plain: string | null;
  /** What it is called in other languages, comma separated: hardly any are ever needed. */
  others: string;
}

interface Atlas {
  cities: City[];
  /** x, y, z and radius of each, together so that going through all of them is quick. */
  points: Float64Array;
  /** By placeKey. */
  byPlace: Map<string, City[]>;
}

const placeKey = (city: string, state: string | null, country: string | null): string => `${city}\t${state ?? ''}\t${country ?? ''}`;

let atlas: Atlas | null = null;

/** Read the first time a place is needed, and kept: it takes about a tenth of a second. */
function getAtlas(): Atlas {
  if (atlas) return atlas;
  const lines = gunzipSync(readFileSync(PLACES_FILE)).toString('utf8').split('\n');
  const cities: City[] = [];
  const points = new Float64Array(lines.length * 4);
  const byPlace = new Map<string, City[]>();
  lines.forEach((line, i) => {
    const [name, lat, lng, population, state, country, partOf, plain, others] = line.split('\t') as [
      string, string, string, string, string, string, string, string, string,
    ];
    const city: City = { name, state: state || null, country, partOf: partOf || null, plain: plain || null, others };
    cities.push(city);
    points.set([...toVector(Number(lat), Number(lng)), cityRadiusKm(Number(population))], i * 4);
    const key = placeKey(name, city.state, country);
    const same = byPlace.get(key);
    if (same) same.push(city);
    else byPlace.set(key, [city]);
  });
  atlas = { cities, points, byPlace };
  return atlas;
}

/** Null when the coordinates are nowhere in particular: at sea, or a camera's 0, 0. */
export function placeAt(lat: number, lng: number): Place | null {
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || (lat === 0 && lng === 0)) return null;
  const { cities, points } = getAtlas();
  const [x, y, z] = toVector(lat, lng);
  const distanceTo = (i: number): number =>
    chordKm(x * points[i * 4]! + y * points[i * 4 + 1]! + z * points[i * 4 + 2]!);

  // The city whose edge is nearest; inside several, the one it is deepest in,
  // so that a town surrounded by a large city still has its own middle.
  let nearest = -1;
  let edge = Infinity;
  let depth = Infinity;
  for (let i = 0; i < cities.length; i++) {
    const distance = distanceTo(i);
    const radius = points[i * 4 + 3]!;
    const beyond = Math.max(0, distance - radius);
    if (beyond < edge || (beyond === 0 && edge === 0 && distance / radius < depth)) {
      nearest = i;
      edge = beyond;
      depth = distance / radius;
    }
  }
  if (nearest < 0 || edge > REMOTE_REACH_KM) return null;

  const { name, state, country } = cities[nearest]!;
  if (edge <= REGION_REACH_KM) return { city: edge <= CITY_REACH_KM ? name : null, state, country };

  let abroad = Infinity;
  let outOfState = Infinity;
  for (let i = 0; i < cities.length; i++) {
    const other = cities[i]!;
    if (other.country !== country) abroad = Math.min(abroad, distanceTo(i));
    else if (other.state !== state) outOfState = Math.min(outOfState, distanceTo(i));
  }
  const clearly = distanceTo(nearest) * CLEARLY_FURTHER;
  if (abroad < clearly) return null;
  return { city: null, state: outOfState < clearly ? null : state, country };
}

/** What people call cities, where the list does not have it. */
const CITY_ALSO: Record<string, string[]> = {
  'Bengaluru': ['Bangalore'],
  'Chennai': ['Madras'],
  'Fes': ['Fez'],
  'Ho Chi Minh City': ['Saigon'],
  'Kraków': ['Cracow'],
  'Kyiv': ['Kiev'],
  'Los Angeles': ['LA', 'L.A.'],
  'Marrakesh': ['Marrakech'],
  'Mumbai': ['Bombay'],
  'New York City': ['New York', 'NYC'],
  'Porto': ['Oporto'],
  'San Francisco': ['SF'],
};

/** The same for states and countries. */
const REGION_ALSO: Record<string, string[]> = {
  'Bosnia & Herzegovina': ['Bosnia'],
  'Cape Verde': ['Cabo Verde'],
  'Côte d’Ivoire': ['Ivory Coast'],
  'Czechia': ['Czech Republic'],
  'DC': ['D.C.', 'District of Columbia'],
  'Eswatini': ['Swaziland'],
  'Macau': ['Macao'],
  'Myanmar': ['Burma'],
  'Netherlands': ['Holland'],
  'North Macedonia': ['Macedonia'],
  'South Korea': ['Korea'],
  'Trinidad & Tobago': ['Trinidad', 'Tobago'],
  'Türkiye': ['Turkey'],
  'United Arab Emirates': ['UAE', 'Emirates'],
  'United Kingdom': ['UK', 'Britain', 'Great Britain'],
  'United States': ['USA', 'US', 'U.S.', 'America', 'States'],
  'Vatican City': ['Vatican'],
};

/** Places called like something else that people look for in photos, or say in passing. */
const ORDINARY_WORDS = new Set([
  'along', 'angers', 'antelope', 'bar', 'bath', 'batman', 'bear', 'bell', 'bend', 'best', 'boom', 'born', 'brick',
  'buckeye', 'camp', 'central', 'chihuahua', 'clay', 'cocoa', 'columbine', 'come', 'corona', 'crystal', 'date', 'deal',
  'delta', 'derby', 'dig', 'eagle', 'enterprise', 'forest', 'fountain', 'gap', 'goes', 'golden', 'grapevine', 'green',
  'guinea', 'hit', 'hof', 'holiday', 'hook', 'hue', 'humble', 'hurricane', 'imperial', 'independence', 'jersey', 'la',
  'lens', 'liberal', 'liberty', 'lime', 'magenta', 'male', 'man', 'march', 'marks', 'mentor', 'mine', 'mission',
  'mobile', 'mocha', 'model', 'much', 'mustang', 'nice', 'normal', 'oceanside', 'orange', 'orchards', 'pace', 'panda',
  'paradise', 'paramount', 'pearl', 'plantation', 'plum', 'police', 'reading', 'republic', 'retreat', 'rich', 'rugby',
  'rust', 'rye', 'sake', 'sale', 'salt', 'same', 'sandy', 'santa', 'sari', 'savage', 'save', 'say', 'seaside', 'sparks',
  'split', 'spring', 'states', 'sulphur', 'summit', 'sunrise', 'sunset', 'superior', 'surprise', 'swords', 'temple',
  'tequila', 'terrace', 'than', 'time', 'tours', 'turkey', 'union', 'university', 'us', 'van', 'walnut', 'ware', 'worms',
  'young',
]);

function called(label: string, also: string[] = [], elsewhere: string[] = []): PlaceName[] {
  const certain = new Set([label, ...also]);
  for (const name of [...certain]) {
    if (name.includes('&')) certain.add(name.replace('&', 'and'));
    if (/^the /i.test(name)) certain.add(name.slice(4));
  }
  const named = (name: string, foreign: boolean): PlaceName => {
    const words = tokenize(name).map((token) => token.word);
    return { words, label, doubtful: words.length === 1 && (foreign || ORDINARY_WORDS.has(words[0]!)) };
  };
  return [...[...certain].map((name) => named(name, false)), ...elsewhere.map((name) => named(name, true))].filter(
    (name) => name.words.length > 0,
  );
}

const namesByPlace = new Map<string, PlaceName[]>();

/**
 * Everything someone could say to mean a place in their library: its city, the
 * larger one that is part of, its state and its country.
 */
export function namesOf({ city, state, country }: Place): PlaceName[] {
  const key = placeKey(city ?? '', state, country);
  const known = namesByPlace.get(key);
  if (known) return known;

  const names: PlaceName[] = [];
  const { byPlace } = getAtlas();
  /** There can be several of the same name in a country; they share what they are called. */
  const addCity = (name: string): City[] => {
    const same = byPlace.get(placeKey(name, state, country)) ?? [];
    const plain = same.flatMap((one) => one.plain ?? []);
    names.push(...called(name, [...plain, ...(CITY_ALSO[name] ?? [])], same.flatMap((one) => one.others.split(',').filter(Boolean))));
    return same;
  };
  if (city) {
    const larger = new Set(addCity(city).flatMap((one) => one.partOf ?? []));
    for (const name of larger) addCity(name);
  }
  for (const region of [state, country]) if (region) names.push(...called(region, REGION_ALSO[region]));
  namesByPlace.set(key, names);
  return names;
}
