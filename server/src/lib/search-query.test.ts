import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseQuery, type KnownPlace, type QueryContext } from './search-query.js';

/** A Tuesday. */
const TODAY = '2026-12-22';

const people = [
  { id: 'sam', name: 'Sam Smith' },
  { id: 'anna', name: 'Anna' },
  { id: 'zoe', name: 'Zoë' },
];
const groups = [
  { id: 'family', name: 'Family' },
  { id: 'climbers', name: 'Climbing friends' },
];

const parse = (query: string, more: Partial<QueryContext> = {}) =>
  parseQuery(query, { today: TODAY, southern: false, people, groups, ...more });

/** The one date in a search, as "from to" with .. for no limit. */
function dateIn(query: string, more: Partial<QueryContext> = {}): string | null {
  const dates = parse(query, more).filters.filter((filter) => filter.kind === 'date');
  assert.ok(dates.length <= 1, `${query}: ${dates.map((d) => d.label).join(', ')}`);
  const span = dates[0]?.kind === 'date' ? dates[0].span : null;
  return span && `${span.yearly ? 'yearly ' : ''}${span.from ?? '..'} ${span.to ?? '..'}`;
}
const labels = (query: string, more: Partial<QueryContext> = {}) => parse(query, more).filters.map((filter) => filter.label);

describe('a search taken apart', () => {
  it('finds the person, the date and what is left', () => {
    const { filters, text } = parse('Sam at the beach last summer');
    assert.deepEqual(filters.map((f) => [f.kind, f.label, f.source]), [
      ['person', 'Sam Smith', 'Sam'],
      ['date', 'Summer 2026', 'last summer'],
    ]);
    assert.equal(text, 'beach');
  });

  it('leaves a plain description exactly as typed', () => {
    for (const query of ['a dog on the beach', 'sunset over water', 'IMG_2023.jpg', 'red summer dress', 'the christmas tree', 'video game']) {
      assert.deepEqual(parse(query), { filters: [], text: query });
    }
  });

  it('needs no description', () => {
    assert.equal(parse('photos of Sam from 2023').text, '');
    assert.equal(parse('show me all pictures with Anna').text, '');
  });

  it('keeps the words between filters readable', () => {
    assert.equal(parse('a dog with Sam on a beach in 2023').text, 'dog on a beach');
    assert.equal(parse('birthday with Anna in 2023').text, 'birthday');
  });
});

describe('people in a search', () => {
  it('match by first name, whole name, accents or not', () => {
    assert.deepEqual(labels('sam smith'), ['Sam Smith']);
    assert.deepEqual(labels('zoe hiking'), ['Zoë']);
    assert.deepEqual(labels("Anna's birthday"), ['Anna']);
    assert.deepEqual(labels('smith'), []);
    assert.deepEqual(labels('sample annals'), []);
  });

  it('take everyone a first name fits, and only one for a whole name', () => {
    const twoSams = { people: [...people, { id: 'sam2', name: 'Sam Jones' }, { id: 'sam3', name: 'Sam' }] };
    const [both] = parse('sam', twoSams).filters;
    assert.ok(both?.kind === 'person');
    assert.deepEqual(both.personIds, ['sam', 'sam2', 'sam3']);
    assert.equal(both.label, 'Sam');
    const [one] = parse('sam jones', twoSams).filters;
    assert.deepEqual(one?.kind === 'person' && one.personIds, ['sam2']);
  });

  it('are together with "and", either with "or", and left out with "without"', () => {
    assert.equal(parse('Sam and Anna').filters.length, 2);
    const [either, ...others] = parse('Sam or Anna at the beach').filters;
    assert.deepEqual(either?.kind === 'person' && either.personIds, ['sam', 'anna']);
    assert.equal(either?.label, 'Sam Smith or Anna');
    assert.equal(either?.source, 'Sam or Anna');
    assert.equal(others.length, 0);
    const [, out] = parse('Sam without Anna').filters;
    assert.ok(out?.kind === 'person' && out.without);
    assert.equal(out.label, 'Without Anna');
  });

  it('can be me', () => {
    assert.deepEqual(labels('me at the beach'), []);
    assert.deepEqual(labels('me at the beach', { people: [{ id: 'me', name: 'Me' }] }), ['Me']);
  });

  it('can be a group', () => {
    const { filters, text } = parse('climbing friends in 2024');
    assert.deepEqual(filters.map((f) => f.kind), ['group', 'date']);
    assert.equal(text, '');
    assert.deepEqual(labels('climbing'), []);
  });

  it('can be told apart from a month of the same name', () => {
    const may = { people: [{ id: 'may', name: 'May' }, { id: 'june', name: 'June Carter' }, { id: 'summer', name: 'Summer' }] };
    assert.deepEqual(labels('May at the beach', may), ['May']);
    assert.deepEqual(labels('with June', may), ['June Carter']);
    assert.deepEqual(labels('Summer swimming', may), ['Summer']);
    assert.deepEqual(labels('beach in may', may), ['Any May']);
    assert.deepEqual(labels('may 2023', may), ['May 2023']);
    assert.deepEqual(labels('june 5', may), ['Any June 5']);
    assert.deepEqual(labels('June in june', may), ['June Carter', 'Any June']);
  });

  it('can be taken back', () => {
    const rose = { people: [{ id: 'rose', name: 'Rose' }] };
    assert.deepEqual(labels('red rose last week', rose), ['Rose', 'Last week']);
    const { filters, text } = parse('red rose last week', { ...rose, literal: ['rose'] });
    assert.deepEqual(filters.map((f) => f.kind), ['date']);
    assert.equal(text, 'red rose');
    assert.deepEqual(parse('last summer', { literal: ['last summer'] }), { filters: [], text: 'last summer' });
  });
});

describe('dates in a search', () => {
  const cases: [string, string | null][] = [
    ['today', '2026-12-22 2026-12-22'],
    ['yesterday', '2026-12-21 2026-12-21'],
    ['2023', '2023-01-01 2023-12-31'],
    ['beach 2023', '2023-01-01 2023-12-31'],
    ['in the 2010s', '2010-01-01 2019-12-31'],
    ['june 2023', '2023-06-01 2023-06-30'],
    ['feb 2024', '2024-02-01 2024-02-29'],
    ['june 5 2023', '2023-06-05 2023-06-05'],
    ['June 5th, 2023', '2023-06-05 2023-06-05'],
    ['5th of june 2023', '2023-06-05 2023-06-05'],
    ['2023-06', '2023-06-01 2023-06-30'],
    ['2023-06-05', '2023-06-05 2023-06-05'],
    ['2023-13', null],
    ['2099', null],
    ['june', 'yearly 06-01 06-30'],
    ['snow in march', 'yearly 03-01 03-31'],
    ['protest march', null],
    ['in summer', 'yearly 06-01 08-31'],
    ['summer', 'yearly 06-01 08-31'],
    ['Sam in the winter', 'yearly 12-01 02-29'],
    ['fall leaves', null],
    ['in christmas pyjamas', null],
    ['at christmas', 'yearly 12-24 12-26'],
    ['christmas', null],
    ['summer of 2023', '2023-06-01 2023-08-31'],
    ['winter 2023', '2023-12-01 2024-02-29'],
    ['last summer', '2026-06-01 2026-08-31'],
    ['last winter', '2025-12-01 2026-02-28'],
    ['this winter', '2026-12-01 2027-02-28'],
    ['last june', '2026-06-01 2026-06-30'],
    ['last december', '2025-12-01 2025-12-31'],
    ['last christmas', '2025-12-24 2025-12-26'],
    ['christmas in 2022', '2022-12-24 2022-12-26'],
    ["new year's eve 2024", '2024-12-31 2025-01-01'],
    ['thanksgiving 2024', '2024-11-28 2024-11-28'],
    ['last thanksgiving', '2026-11-26 2026-11-26'],
    ['this week', '2026-12-21 2026-12-27'],
    ['last week', '2026-12-14 2026-12-20'],
    ['last weekend', '2026-12-19 2026-12-20'],
    ['this weekend', '2026-12-19 2026-12-20'],
    ['last month', '2026-11-01 2026-11-30'],
    ['this year', '2026-01-01 2026-12-31'],
    ['last year', '2025-01-01 2025-12-31'],
    ['on friday', '2026-12-18 2026-12-18'],
    ['last tuesday', '2026-12-15 2026-12-15'],
    ['black friday', null],
    ['two years ago', '2024-01-01 2024-12-31'],
    ['3 months ago', '2026-09-01 2026-09-30'],
    ['2 weeks ago', '2026-12-07 2026-12-13'],
    ['5 days ago', '2026-12-17 2026-12-17'],
    ['the last 3 months', '2026-09-22 2026-12-22'],
    ['past year', '2025-12-22 2026-12-22'],
    ['since 2020', '2020-01-01 ..'],
    ['before june 2023', '.. 2023-05-31'],
    ['after 2020', '2021-01-01 ..'],
    ['since last summer', '2026-06-01 ..'],
    ['before sunset', null],
    ['between 2019 and 2021', '2019-01-01 2021-12-31'],
    ['from 2019 to 2021', '2019-01-01 2021-12-31'],
    ['2019-2021', '2019-01-01 2021-12-31'],
    ['june to august 2023', '2023-06-01 2023-08-31'],
    ['november to february 2023', '2022-11-01 2023-02-28'],
    ['a one year old', null],
    ['two dogs', null],
  ];
  for (const [query, expected] of cases) {
    it(query, () => assert.equal(dateIn(query), expected));
  }

  it('turns the seasons round south of the equator', () => {
    assert.equal(dateIn('last summer', { southern: true }), '2025-12-01 2026-02-28');
    assert.equal(dateIn('winter 2023', { southern: true }), '2023-06-01 2023-08-31');
    assert.equal(dateIn('in autumn', { southern: true }), 'yearly 03-01 05-31');
  });

  it('names them', () => {
    assert.deepEqual(labels('winter 2023'), ['Winter 2023–24']);
    assert.deepEqual(labels('between 2019 and 2021'), ['2019 – 2021']);
    assert.deepEqual(labels('since june 2023'), ['Since June 2023']);
    assert.deepEqual(labels('in summer'), ['Any summer']);
    assert.deepEqual(labels('past 3 weeks'), ['Past 3 weeks']);
  });
});

describe('videos in a search', () => {
  it('are asked for by name', () => {
    const { filters, text } = parse('videos of Sam swimming in 2025');
    assert.deepEqual(filters.map((f) => f.label), ['Videos', 'Sam Smith', '2025']);
    assert.equal(text, 'swimming');
    assert.deepEqual(labels('birthday video'), ['Videos']);
  });
});

describe('places in a search', () => {
  /** Where they have photos from, and what each is called; ? for doubtful. */
  const library: string[][] = [
    ['Paris', 'France'],
    ['Nice?', 'France'],
    ['New York City', 'New York', 'United States', 'US?'],
    ['Portland', 'Oregon', 'United States', 'US?'],
    ['Portland', 'Maine', 'United States', 'US?'],
    ['Bath?', 'England', 'United Kingdom'],
    ['Croydon', 'London', 'England', 'United Kingdom'],
    ['Sydney', 'Australia'],
    ['Istanbul', 'Turkey?'],
    ['The Hague', 'Netherlands'],
  ];
  const places: KnownPlace[] = library.flatMap((names, id) =>
    names.map((name) => ({
      id,
      label: name.replace('?', ''),
      words: name.replace('?', '').toLowerCase().split(' '),
      doubtful: name.endsWith('?'),
    })),
  );
  /** "Label" of each filter, a place with the numbers of the places it means. */
  const found = (query: string, more: Partial<QueryContext> = {}) =>
    parse(query, { places, ...more }).filters.map((f) => (f.kind === 'place' ? `${f.label} ${f.placeIds.join('+')}` : f.label));
  const text = (query: string) => parse(query, { places }).text;

  it('goes with a person, a date and what is left', () => {
    assert.deepEqual(found('Sam at the beach in France last summer'), ['Sam Smith', 'France 0+1', 'Summer 2026']);
    assert.equal(text('Sam at the beach in France last summer'), 'beach');
    assert.deepEqual(found('paris'), ['Paris 0']);
    assert.deepEqual(found("photos of Paris' bridges"), ['Paris 0']);
  });

  it('takes the longest name', () => {
    assert.deepEqual(found('new york'), ['New York 2']);
    assert.deepEqual(found('New York City 2024'), ['New York City 2', '2024']);
    assert.deepEqual(found('the hague'), ['The Hague 9']);
  });

  it('finds the suburbs with the city', () => {
    assert.deepEqual(found('london'), ['London 6']);
  });

  it('says which of several with the state or country after it', () => {
    assert.deepEqual(found('Portland'), ['Portland 3+4']);
    assert.deepEqual(found('Portland, Oregon'), ['Portland, Oregon 3']);
    assert.deepEqual(found('portland maine 2025'), ['Portland, Maine 4', '2025']);
  });

  it('takes several places as either', () => {
    assert.deepEqual(found('Paris or London'), ['Paris or London 0+6']);
    assert.deepEqual(found('Paris and London'), ['Paris 0', 'London 6']);
  });

  it('leaves places out', () => {
    assert.deepEqual(found('France without Paris'), ['France 0+1', 'Without Paris 0']);
    assert.deepEqual(found('Sam not in England'), ['Sam Smith', 'Without England 5+6']);
  });

  it('leaves ordinary words alone', () => {
    for (const query of ['nice sunset', 'Nice sunset', 'baby bath time', 'turkey dinner', 'dog in nice clothes', 'with us']) {
      assert.deepEqual(parse(query, { places }), { filters: [], text: query });
    }
  });

  it('takes the same words for a place where they are one', () => {
    assert.deepEqual(found('Sam in nice'), ['Sam Smith', 'Nice 1']);
    assert.deepEqual(found('boats in nice with Sam'), ['Nice 1', 'Sam Smith']);
    assert.deepEqual(found('in turkey 2023'), ['Turkey 8', '2023']);
    assert.deepEqual(found('Nice, France'), ['Nice, France 1']);
    assert.deepEqual(found('boats Nice'), ['Nice 1']);
    assert.deepEqual(found('US 2024'), ['US 2+3+4', '2024']);
    assert.deepEqual(found('in the US'), ['US 2+3+4']);
  });

  it('knows a person from a place of the same name', () => {
    const sydney = { people: [...people, { id: 'sydney', name: 'Sydney Jones' }] };
    assert.deepEqual(found('Sydney', sydney), ['Sydney Jones']);
    assert.deepEqual(found('photos from Sydney', sydney), ['Sydney Jones']);
    assert.deepEqual(found('Sydney in Sydney', sydney), ['Sydney Jones', 'Sydney 7']);
  });

  it('needs no more words for a trip', () => {
    assert.equal(text('our trip to Paris'), '');
    assert.equal(text('road trip in Oregon'), 'road trip');
    assert.equal(parse('vacation 2023', { places }).text, 'vacation');
  });

  it('does not know places they have no photos from', () => {
    assert.deepEqual(found('Sam in Rome'), ['Sam Smith']);
    assert.equal(text('Sam in Rome'), 'Rome');
  });

  it('gives the words back when asked', () => {
    assert.deepEqual(parse('paris', { places, literal: ['paris'] }), { filters: [], text: 'paris' });
  });
});
