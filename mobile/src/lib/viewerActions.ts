/**
 * Which actions the photo viewer offers for a photo, in order, and which of
 * them fit on its bar.
 *
 * The bar labels every action, so it holds at most five; past that the last
 * place becomes More, which opens the rest in a sheet. Icons alone had fitted
 * six, but nobody could tell a reaction from a favourite or info from
 * comments without trying them.
 */

export type ViewerActionKey =
  | 'react'
  | 'comments'
  | 'favourite'
  | 'share'
  | 'save'
  | 'edit'
  | 'info'
  | 'backup'
  | 'delete';

export interface ViewerContext {
  /** Only on the phone, not in Platen yet. */
  localOnly: boolean;
  /** Opened from a shared album, and in Platen. */
  inAlbum: boolean;
  /** The person's own photo (or one only on their phone). */
  ownPhoto: boolean;
  /** There is a copy of it on this phone already. */
  onPhone: boolean;
  video: boolean;
  /** This phone can trim videos. */
  canTrim: boolean;
}

/** The actions for a photo, most used first. */
export function viewerActions(context: ViewerContext): ViewerActionKey[] {
  const editable = !context.video || context.canTrim;
  if (context.localOnly) {
    return ['favourite', 'share', ...(editable ? (['edit'] as const) : []), 'backup', 'delete'];
  }
  if (context.inAlbum) {
    // A shared album's photo: what people say about it comes first.
    return [
      'react',
      'comments',
      'share',
      ...(context.onPhone ? [] : (['save'] as const)),
      'info',
      ...(context.ownPhoto ? (['delete'] as const) : []),
    ];
  }
  return ['favourite', 'share', ...(editable ? (['edit'] as const) : []), 'info', 'delete'];
}

/** The most the bar holds, More included. */
export const BAR_MAX = 5;

/** What goes on the bar and what goes under More. */
export function splitActions<T>(actions: readonly T[], max: number = BAR_MAX): { bar: T[]; more: T[] } {
  if (actions.length <= max) return { bar: [...actions], more: [] };
  const keep = Math.max(0, max - 1);
  return { bar: actions.slice(0, keep), more: actions.slice(keep) };
}
