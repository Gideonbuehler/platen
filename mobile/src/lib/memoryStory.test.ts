import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Asset, Memory } from '../types';
import { buildSlides, firstSlideOf, storyTitle } from './memoryStory';

const asset = (id: string, type: 'image' | 'video' = 'image') => ({ id, type }) as Asset;
const memory = (yearsAgo: number, assets: Asset[]): Memory => ({
  year: 2026 - yearsAgo,
  yearsAgo,
  date: `${2026 - yearsAgo}-11-30`,
  assetCount: assets.length,
  assets,
});

describe('on this day, as a story', () => {
  it('plays each year’s stills in turn, numbering them within their year', () => {
    const slides = buildSlides([
      memory(1, [asset('a'), asset('v', 'video'), asset('b')]),
      memory(3, [asset('c')]),
    ]);
    assert.deepEqual(
      slides.map((s) => [s.asset.id, s.memoryIndex, s.index, s.of]),
      [
        ['a', 0, 0, 2],
        ['b', 0, 1, 2],
        ['c', 1, 0, 1],
      ],
    );
  });

  it('shows a day of only videos rather than skipping it', () => {
    assert.deepEqual(buildSlides([memory(2, [asset('v', 'video')])]).map((s) => s.asset.id), ['v']);
  });

  it('starts at the year whose card was tapped', () => {
    const slides = buildSlides([memory(1, [asset('a'), asset('b')]), memory(3, [asset('c')])]);
    assert.equal(firstSlideOf(slides, 1), 2);
    assert.equal(firstSlideOf(slides, 7), 0);
  });

  it('titles a slide with how long ago and the date', () => {
    const title = storyTitle(memory(1, []));
    assert.match(title, /^A year ago · /);
    assert.match(title, /2025/);
    assert.match(storyTitle(memory(4, [])), /^4 years ago · /);
  });
});
