/**
 * Makes server/places/cities.tsv.gz, the places lib/places.ts knows, from
 * GeoNames' list of every place with more than 15,000 people.
 *
 *   curl -O https://download.geonames.org/export/dump/cities15000.zip && unzip cities15000.zip
 *   npx tsx src/tools/build-places.ts cities15000.txt
 *
 * Only needed to bring the list up to date; the result is part of the
 * repository, so neither a build nor a running server fetches anything.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { cityRadiusKm, distanceKm, PLACES_FILE } from '../lib/places.js';

/**
 * Districts, and places nobody lives in any more. A photo by the Eiffel Tower
 * is from Paris, not from "Paris 07".
 */
const NOT_A_CITY = new Set(['PPLX', 'PPLL', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']);

/** Smaller places keep only their own name, not what every other language calls them. */
const WELL_KNOWN_POPULATION = 50_000;

/** Most names in the list are the English ones, like the countries' here; these are not. */
const CITY_NAMES: Record<string, string> = {
  Brugge: 'Bruges',
  Gent: 'Ghent',
  Irákleion: 'Heraklion',
  Köln: 'Cologne',
  Luzern: 'Lucerne',
  Makkah: 'Mecca',
  Sevilla: 'Seville',
};

/** Where the standard English name is not what people would write. */
const COUNTRY_NAMES: Record<string, string> = {
  CD: 'DR Congo',
  CG: 'Congo',
  HK: 'Hong Kong',
  MM: 'Myanmar',
  MO: 'Macau',
  XK: 'Kosovo',
};

/** Only where people name the state along with the city; the list has codes, not names. */
const STATE_NAMES: Record<string, Record<string, string>> = {
  AU: {
    '01': 'Australian Capital Territory', '02': 'New South Wales', '03': 'Northern Territory', '04': 'Queensland',
    '05': 'South Australia', '06': 'Tasmania', '07': 'Victoria', '08': 'Western Australia',
  },
  CA: {
    '01': 'Alberta', '02': 'British Columbia', '03': 'Manitoba', '04': 'New Brunswick', '05': 'Newfoundland and Labrador',
    '07': 'Nova Scotia', '08': 'Ontario', '09': 'Prince Edward Island', '10': 'Quebec', '11': 'Saskatchewan',
    '12': 'Yukon', '13': 'Northwest Territories', '14': 'Nunavut',
  },
  GB: { ENG: 'England', NIR: 'Northern Ireland', SCT: 'Scotland', WLS: 'Wales' },
  US: {
    AK: 'Alaska', AL: 'Alabama', AR: 'Arkansas', AZ: 'Arizona', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
    DC: 'DC', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', IA: 'Iowa', ID: 'Idaho',
    IL: 'Illinois', IN: 'Indiana', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', MA: 'Massachusetts', MD: 'Maryland',
    ME: 'Maine', MI: 'Michigan', MN: 'Minnesota', MO: 'Missouri', MS: 'Mississippi', MT: 'Montana', NC: 'North Carolina',
    ND: 'North Dakota', NE: 'Nebraska', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NV: 'Nevada',
    NY: 'New York', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
    SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VA: 'Virginia', VT: 'Vermont',
    WA: 'Washington', WI: 'Wisconsin', WV: 'West Virginia', WY: 'Wyoming',
  },
};

const english = new Intl.DisplayNames(['en'], { type: 'region' });
const fold = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

interface Row {
  name: string;
  lat: number;
  lng: number;
  population: number;
  country: string;
  state: string;
  region: string;
  /** The local name, or the one without special letters where taking the accents off is not enough (Tromsø). */
  plain: string;
  others: string[];
}

function readRow(line: string): Row | null {
  const field = line.split('\t');
  const [, local, ascii, alternates] = field as [string, string, string, string];
  const [lat, lng, population] = [Number(field[4]), Number(field[5]), Number(field[14])];
  const [kind, code, region] = [field[7]!, field[8]!, field[10]!];
  if (NOT_A_CITY.has(kind) || /^Paris \d/.test(local)) return null;
  const name = population >= WELL_KNOWN_POPULATION ? (CITY_NAMES[local] ?? local) : local;

  // Names in our alphabet that could be typed. Not airport codes, nor the
  // spellings a machine made from other alphabets, which are in lowercase.
  const known = population >= WELL_KNOWN_POPULATION || kind === 'PPLC';
  const others = new Map<string, string>();
  for (const other of [local, ...(known ? alternates.split(',') : [])]) {
    if (/^\p{Lu}[\p{Script=Latin}\p{M} .'’-]{3,}$/u.test(other) && other !== other.toUpperCase()) others.set(fold(other), other);
  }
  others.delete(fold(name));
  others.delete(fold(ascii));

  return {
    name,
    lat,
    lng,
    population,
    country: COUNTRY_NAMES[code] ?? english.of(code) ?? code,
    state: STATE_NAMES[code]?.[region] ?? '',
    region: `${code}.${region}`,
    plain: name !== local ? local : fold(ascii) !== fold(name) ? ascii : '',
    others: [...others.values()],
  };
}

const source = process.argv[2];
if (!source) {
  console.error('Usage: tsx src/tools/build-places.ts <cities15000.txt>');
  process.exit(1);
}

const rows = readFileSync(source, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map(readRow)
  .filter((row) => row !== null)
  .sort((a, b) => b.population - a.population);

const byRegion = new Map<string, Row[]>();
for (const row of rows) {
  const same = byRegion.get(row.region);
  if (same) same.push(row);
  else byRegion.set(row.region, [row]);
}

/** The city a place has grown together with: Croydon is in London, to anyone looking for London. */
function partOf(row: Row): string {
  // Largest first, so this is the largest. Only within the same state, or
  // Newark would be New York.
  const city = byRegion
    .get(row.region)!
    .find((other) => other.population > 3 * row.population && distanceKm(row, other) < cityRadiusKm(other.population));
  return city ? city.name : '';
}

const lines = rows.map((row) =>
  [row.name, row.lat.toFixed(4), row.lng.toFixed(4), row.population, row.state, row.country, partOf(row), row.plain, row.others.join(',')].join('\t'),
);
writeFileSync(PLACES_FILE, gzipSync(lines.join('\n'), { level: 9 }));
console.log(`${rows.length} places written to ${PLACES_FILE}`);
