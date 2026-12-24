import type { AlbumActivity } from '../types';
import { nameOf, whatWasAdded } from './activityFeed';

/** The last thing that happened, in a line: under an album's name. */
export function newsLine(entry: AlbumActivity, self: string | undefined): string {
  const who = nameOf(entry.user, self);
  if (entry.kind === 'joined') return `${who} joined`;
  if (entry.kind === 'added') return `${who} added ${whatWasAdded(entry.assets, entry.assetCount)}`;
  const said = entry.body?.replace(/\s+/g, ' ').trim();
  return said ? `${who}: ${said}` : `${who} commented`;
}
