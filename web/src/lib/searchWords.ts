/**
 * The search box's own rules: what it suggests, and which words the person
 * asked not to be read as a person or a date. Kept in step with the phone app's.
 */

/** Their day, YYYY-MM-DD, so "last week" is about their week and not the server's. */
export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Forgets the words taken back once they are no longer in the box. */
export function stillTyped(literal: string[], input: string): string[] {
  const typed = input.toLowerCase();
  const kept = literal.filter((words) => typed.includes(words.toLowerCase()));
  return kept.length === literal.length ? literal : kept;
}

/** Descriptions, for a server that can search by what photos show. */
const DESCRIPTIONS = ['sunset over water', 'birthday cake', 'dog on a beach', 'city at night', 'a plate of food'];

/**
 * Searches to try, with the names of the people they have the most photos of:
 * a real name teaches that names work better than any explanation.
 */
export function searchIdeas(
  people: { name: string | null; assetCount: number }[],
  describes: boolean,
): string[] {
  const names = people
    .filter((person) => person.name?.trim())
    .sort((a, b) => b.assetCount - a.assetCount)
    .map((person) => person.name!.trim().split(/\s+/)[0]!);
  const [first, second] = [...new Set(names)];
  return [
    first && (describes ? `${first} at the beach last summer` : `${first} last summer`),
    first && second && `${first} and ${second}`,
    'last weekend',
    'videos from last year',
    ...(describes ? ['snow last winter', ...DESCRIPTIONS] : ['in december']),
  ].filter((idea): idea is string => Boolean(idea));
}

/** Said above the photos when the words left over matched none of them. */
export function ignoredNotice(text: string): string {
  return `Nothing matched “${text}”, so this is everything that fits the rest.`;
}
