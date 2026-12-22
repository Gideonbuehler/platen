import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  buildRows,
  dayLabel,
  daysToCome,
  expectedDayAt,
  expectedHeight,
  monthLabel,
  placeOf,
  rowAt,
  rowOffsets,
} from './gridRows';

const today = new Date(2026, 10, 28, 12, 0, 0);
const at = (iso: string, id: string) => ({ id, takenAt: iso, takenAtOffset: null });

describe('grid rows', () => {
  it('puts each day under a header, in rows of the column count', () => {
    const assets = [
      ...['a', 'b', 'c', 'd', 'e'].map((id) => at('2026-06-04T12:00:00.000Z', id)),
      at('2025-06-03T12:00:00.000Z', 'f'),
    ];
    const rows = buildRows(assets, 3, true, today);
    assert.deepEqual(
      rows.map((r) => (r.kind === 'header' ? `# ${r.label}` : r.assets.map((a) => a.id).join(''))),
      [`# ${dayLabel(assets[0]!.takenAt, null, today)}`, 'abc', 'de', `# ${dayLabel(assets[5]!.takenAt, null, today)}`, 'f'],
    );
    assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, 'row keys must be unique');
  });

  it('labels photo rows with their day, for the scrollbar', () => {
    const rows = buildRows([at('2026-06-04T12:00:00.000Z', 'a')], 3, true, today);
    assert.equal(rows[1]!.label, rows[0]!.label);
  });

  it('skips headers when not grouping', () => {
    const rows = buildRows(['a', 'b', 'c', 'd'].map((id) => at('2026-06-04T12:00:00.000Z', id)), 2, false, today);
    assert.deepEqual(rows.map((r) => r.kind), ['photos', 'photos']);
  });

  it('knows where every row is and which row is at an offset', () => {
    const rows = buildRows(['a', 'b', 'c', 'd', 'e'].map((id) => at('2026-06-04T12:00:00.000Z', id)), 2, true, today);
    const { offsets, total } = rowOffsets(rows, 44, 100);
    assert.deepEqual(offsets, [0, 44, 144, 244]);
    assert.equal(total, 344);
    assert.equal(rowAt(offsets, 0), 0);
    assert.equal(rowAt(offsets, 43), 0);
    assert.equal(rowAt(offsets, 44), 1);
    assert.equal(rowAt(offsets, 300), 3);
    assert.equal(rowAt(offsets, 10_000), 3);
    assert.equal(rowAt([], 5), -1);
  });

  it('calls today Today', () => {
    assert.equal(dayLabel(new Date(Date.UTC(2026, 10, 28, 12)).toISOString(), null, today), 'Today');
  });
});

describe('what a day is called', () => {
  const day = '2026-06-04T12:00:00.000Z';

  it('names the place most of a day was taken in', () => {
    const from = (city: string | null, country: string | null = null) => ({ ...at(day, 'x'), exif: { city, country } });
    assert.equal(placeOf([from('Porto'), from('Lisbon'), from('Lisbon')]), 'Lisbon');
    assert.equal(placeOf([from(null, 'Portugal'), at(day, 'y')]), 'Portugal');
    assert.equal(placeOf([at(day, 'z')]), '');
  });

  it('names months, with the year when it is another one', () => {
    assert.ok(!monthLabel('2026-06-04T12:00:00.000Z', null, today).includes('2026'));
    assert.ok(monthLabel('2024-06-04T12:00:00.000Z', null, today).includes('2024'));
    // 23:30 UTC on 31 May is already June where it was taken.
    assert.equal(monthLabel('2026-05-31T23:30:00.000Z', '+02:00', today), monthLabel('2026-06-10T12:00:00.000Z', null, today));
  });
});

describe('the whole timeline, before it has loaded', () => {
  const days = [
    { date: '2024-06-02', count: 5 },
    { date: '2024-06-01', count: 3 },
    { date: '2024-05-30', count: 0 },
  ];

  it('is as tall as every day it will hold: a header and rows of photos each', () => {
    // 4 per row: day one is a header and 2 rows, day two a header and 1 row.
    assert.equal(expectedHeight(days, 4, 40, 100), 40 + 200 + 40 + 100);
  });

  it('knows which day is where, so the scrollbar can name it before it loads', () => {
    assert.equal(expectedDayAt(days, 4, 40, 100, 0), '2024-06-02');
    assert.equal(expectedDayAt(days, 4, 40, 100, 239), '2024-06-02');
    assert.equal(expectedDayAt(days, 4, 40, 100, 240), '2024-06-01');
    assert.equal(expectedDayAt(days, 4, 40, 100, 380), null);
  });

  it('counts only what is still to load past the photos already here', () => {
    const loaded = [at('2024-06-02T12:00:00.000Z', 'a'), at('2024-06-01T12:00:00.000Z', 'b')];
    assert.deepEqual(daysToCome(days, loaded), [
      { date: '2024-06-01', count: 2 },
      { date: '2024-05-30', count: 0 },
    ]);
    assert.deepEqual(daysToCome(days, []), days);
  });
});
