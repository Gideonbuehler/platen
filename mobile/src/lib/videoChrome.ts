/**
 * While a video plays, the viewer's controls step aside after a moment, as a
 * video app's do, and a tap on the video brings them back.
 */

/** How long the controls stay up, untouched, over a playing video. */
export const CONTROLS_HIDE_MS = 3000;

export interface ControlsState {
  /** The video is playing. */
  playing: boolean;
  /** The controls are showing. */
  shown: boolean;
  /** A finger is on one of the controls (seek bar, frame strip, step arrow). */
  held: boolean;
  /** Something else is open over the video: a menu, the info, the comments, a swipe under way. */
  busy: boolean;
}

/** Whether the controls are to hide after CONTROLS_HIDE_MS untouched. */
export function autoHideControls({ playing, shown, held, busy }: ControlsState): boolean {
  return playing && shown && !held && !busy;
}
