import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { namesOf, placeAt } from './places.js';

const at = (lat: number, lng: number): string | null => {
  const place = placeAt(lat, lng);
  return place && [place.city ?? '–', place.state, place.country].filter(Boolean).join(', ');
};

describe('where a photo was taken', () => {
  it('is the city, not the suburb whose centre is closer', () => {
    assert.equal(at(48.8584, 2.2945), 'Paris, France'); // The Eiffel Tower.
    assert.equal(at(51.47, -0.4543), 'London, England, United Kingdom'); // Heathrow.
    assert.equal(at(35.6595, 139.7005), 'Tokyo, Japan'); // Shibuya.
  });

  it('is still the smaller town in the middle of it', () => {
    assert.equal(at(48.8352, 2.2409), 'Boulogne-Billancourt, France');
    assert.equal(at(34.01, -118.496), 'Santa Monica, California, United States');
  });

  it('is only the state or country far from any town', () => {
    assert.equal(at(37.7456, -119.5936), '–, California, United States'); // Yosemite.
    assert.equal(at(-25.3444, 131.0369), '–, Northern Territory, Australia'); // Uluru.
    assert.equal(at(64.3138, -20.2995), '–, Iceland'); // Geysir.
    assert.equal(at(36.4618, 25.3753), '–, Greece'); // Santorini, with Turkey not far off.
  });

  it('is nowhere at sea, at 0, 0, or with impossible coordinates', () => {
    assert.equal(at(35, -40), null);
    assert.equal(at(0, 0), null);
    assert.equal(at(Number.NaN, 10), null);
    assert.equal(at(95, 10), null);
  });

  it('works on both sides of the date line', () => {
    assert.equal(placeAt(-17.8, 177.95)?.country, 'Fiji');
    assert.equal(placeAt(-16.8, -179.99)?.country, 'Fiji');
  });

  it('knows every state it names', () => {
    // The codes in the list are numbers in Canada and Australia, easy to mix up.
    for (const [lat, lng, state] of [
      [49.2827, -123.1207, 'British Columbia'], [43.6532, -79.3832, 'Ontario'], [45.5019, -73.5674, 'Quebec'],
      [44.6488, -63.5752, 'Nova Scotia'], [51.0447, -114.0719, 'Alberta'], [47.5615, -52.7126, 'Newfoundland and Labrador'],
      [-37.8136, 144.9631, 'Victoria'], [-27.4698, 153.0251, 'Queensland'], [-31.9523, 115.8613, 'Western Australia'],
      [-34.9285, 138.6007, 'South Australia'], [-42.8821, 147.3272, 'Tasmania'], [55.9533, -3.1883, 'Scotland'],
      [51.4816, -3.1791, 'Wales'], [54.5973, -5.9301, 'Northern Ireland'], [38.9072, -77.0369, 'DC'],
    ] as const) {
      assert.equal(placeAt(lat, lng)?.state, state);
    }
  });
});

describe('what a place is called', () => {
  const says = (lat: number, lng: number, words: string) => {
    const name = namesOf(placeAt(lat, lng)!).find((one) => one.words.join(' ') === words);
    return name && `${name.label}${name.doubtful ? '?' : ''}`;
  };

  it('has its city, the city around it, its state and its country', () => {
    const croydon = [51.3727, -0.1099] as const;
    assert.equal(says(...croydon, 'croydon'), 'Croydon');
    assert.equal(says(...croydon, 'london'), 'London');
    assert.equal(says(...croydon, 'england'), 'England');
    assert.equal(says(...croydon, 'uk'), 'United Kingdom');
  });

  it('does not reach across a state line', () => {
    assert.equal(says(40.7357, -74.1724, 'new york'), undefined); // Newark.
  });

  it('has the usual short and local names', () => {
    assert.equal(says(40.758, -73.9855, 'nyc'), 'New York City');
    assert.equal(says(50.9413, 6.9583, 'cologne'), 'Cologne');
    assert.equal(says(50.9413, 6.9583, 'koln'), 'Cologne');
    assert.equal(says(69.6492, 18.9553, 'tromso'), 'Tromsø');
    assert.equal(says(52.3676, 4.9041, 'holland'), 'Netherlands');
  });

  it('is doubtful as an ordinary word or in another language', () => {
    assert.equal(says(43.7102, 7.262, 'nice'), 'Nice?');
    assert.equal(says(41.0082, 28.9784, 'turkey'), 'Türkiye?');
    assert.equal(says(43.7696, 11.2558, 'firenze'), 'Florence?');
  });
});
