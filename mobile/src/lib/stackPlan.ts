/**
 * Stacks in the timeline: lookalikes (a burst, retakes of one shot) shown as
 * one photo, the best of them, with the rest behind it. Opening that photo
 * pages through the whole stack before moving on.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

export interface Stack {
  /** The photo shown for the stack: the server's pick of the best. */
  cover: string;
  /** Every photo in it, the cover first. */
  ids: string[];
}

export interface Stacked<T extends { id: string }> {
  /** The list with each stack down to its cover, in the list's own order. */
  shown: T[];
  /** How many photos each shown cover stands for, by its id. */
  countOf: Map<string, number>;
  /** The cover each hidden photo is behind, by the hidden photo's id. */
  coverOf: Map<string, string>;
  /** The photos behind each cover, in the stack's order. */
  behind: Map<string, T[]>;
}

/**
 * Folds `list` into its stacks. Only photos in the list count: a stack with
 * fewer than two of them left (the rest deleted, or filtered out) is no stack,
 * and one whose cover is missing is shown under the next photo of it that is
 * there.
 */
export function applyStacks<T extends { id: string }>(list: readonly T[], stacks: readonly Stack[] | null | undefined): Stacked<T> {
  const countOf = new Map<string, number>();
  const coverOf = new Map<string, string>();
  const behind = new Map<string, T[]>();
  if (!stacks || stacks.length === 0) return { shown: [...list], countOf, coverOf, behind };

  const byId = new Map(list.map((item) => [item.id, item]));
  for (const stack of stacks) {
    const present = [stack.cover, ...stack.ids.filter((id) => id !== stack.cover)].filter(
      (id, index, all) => byId.has(id) && !coverOf.has(id) && !countOf.has(id) && all.indexOf(id) === index,
    );
    if (present.length < 2) continue;
    const [cover, ...rest] = present as [string, ...string[]];
    countOf.set(cover, present.length);
    behind.set(cover, rest.map((id) => byId.get(id)!));
    for (const id of rest) coverOf.set(id, cover);
  }
  return { shown: list.filter((item) => !coverOf.has(item.id)), countOf, coverOf, behind };
}

/** The list the viewer pages through: each cover followed by the photos behind it. */
export function expandStacks<T extends { id: string }>(shown: readonly T[], behind: ReadonlyMap<string, readonly T[]>): T[] {
  if (behind.size === 0) return [...shown];
  const out: T[] = [];
  for (const item of shown) {
    out.push(item);
    const hidden = behind.get(item.id);
    if (hidden) out.push(...hidden);
  }
  return out;
}
