/**
 * Which actions the photo viewer offers for a photo, in order, and which of
 * them fit on its bar.
 *
 * The bar holds six; past that the last place becomes More, which opens the
 * rest in a sheet. Delete is always on the bar, never under More.
 */

export type ViewerActionKey =
  | 'react'
  | 'comments'
  | 'favourite'
  | 'album'
  | 'share'
  | 'save'
  | 'edit'
  | 'info'
  | 'backup'
  | 'secure'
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
  /** From an open locked album or the secure folder. */
  locked?: boolean;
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
      ...(context.ownPhoto ? (['delete'] as const) : []),
      ...(context.onPhone ? [] : (['save'] as const)),
      'info',
      ...(context.ownPhoto && !context.locked ? (['album'] as const) : []),
    ];
  }
  // An edited copy would be saved to the phone's gallery, out in the open.
  if (context.locked) return ['share', 'delete', 'info'];
  return [
    'favourite',
    ...(context.ownPhoto ? (['album'] as const) : []),
    'share',
    'delete',
    'info',
    ...(editable ? (['edit'] as const) : []),
    ...(context.ownPhoto ? (['secure'] as const) : []),
  ];
}

/** The most the bar holds, More included. */
export const BAR_MAX = 6;

/** What goes on the bar and what goes under More. */
export function splitActions<T>(actions: readonly T[], max: number = BAR_MAX): { bar: T[]; more: T[] } {
  if (actions.length <= max) return { bar: [...actions], more: [] };
  const keep = Math.max(0, max - 1);
  return { bar: actions.slice(0, keep), more: actions.slice(keep) };
}
