import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parsePlacesMessage, placesMapHtml, showPlacesScript } from './placesMap';

describe('the places map page', () => {
  it('darkens the map in dark mode only', () => {
    assert.match(placesMapHtml({ dark: true, background: '#000', accent: '#f0f' }), /invert\(1\)/);
    assert.doesNotMatch(placesMapHtml({ dark: false, background: '#fff', accent: '#f0f' }), /invert\(1\)/);
  });

  it('understands only its own messages', () => {
    assert.deepEqual(parsePlacesMessage('{"type":"open","ids":["a","b"]}'), { type: 'open', ids: ['a', 'b'] });
    assert.deepEqual(parsePlacesMessage('{"type":"loaded"}'), { type: 'loaded' });
    assert.equal(parsePlacesMessage('{"type":"open","ids":[1]}'), null);
    assert.equal(parsePlacesMessage('not json'), null);
  });

  it('hands over points without letting a value break out of the script', () => {
    const script = showPlacesScript([{ id: 'x' }], 'http://tower:2283', 'a"); alert(1); ("');
    assert.match(script, /^window\.showPlaces\(/);
    assert.ok(script.includes('"a\\"); alert(1); (\\""'), 'the token was not escaped');
  });
});
