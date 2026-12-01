import type { Asset, Memory } from '../types';

/**
 * "On this day" played as a story: each memory's photos full-screen, one
 * after another, then on to the next year.
 *
 * The cards on For You hand over the memories here before opening the story
 * screen, the way grids hand the viewer its list (see viewer.ts): passing
 * dozens of photos through a route's address would be clumsy, and a story
 * opened cold simply finds nothing and closes.
 */

export interface Slide {
  memoryIndex: number;
  /** Position within that memory, for its progress bars. */
  index: number;
  /** How many slides that memory has. */
  of: number;
  asset: Asset;
}

let story: { memories: Memory[]; start: number } = { memories: [], start: 0 };

export function setStory(memories: Memory[], start: number): void {
  story = { memories, start };
}

export function getStory(): { memories: Memory[]; start: number } {
  return story;
}

/** Stills play; a day that only has videos shows their poster frames instead. */
function storyAssets(memory: Memory): Asset[] {
  const stills = memory.assets.filter((asset) => asset.type === 'image');
  return stills.length > 0 ? stills : memory.assets;
}

/** Every memory's photos, in order, as one sequence of slides. */
export function buildSlides(memories: Memory[]): Slide[] {
  return memories.flatMap((memory, memoryIndex) => {
    const assets = storyAssets(memory);
    return assets.map((asset, index) => ({ memoryIndex, index, of: assets.length, asset }));
  });
}

/** Where the story starts when opened from the card for `memoryIndex`. */
export function firstSlideOf(slides: Slide[], memoryIndex: number): number {
  const at = slides.findIndex((slide) => slide.memoryIndex === memoryIndex);
  return at < 0 ? 0 : at;
}

/** "3 years ago · 30 November 2023". */
export function storyTitle(memory: Memory): string {
  const ago = memory.yearsAgo === 1 ? 'A year ago' : `${memory.yearsAgo} years ago`;
  const [year, month, day] = memory.date.split('-').map(Number);
  const date = new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
  const label = date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `${ago} · ${label}`;
}
