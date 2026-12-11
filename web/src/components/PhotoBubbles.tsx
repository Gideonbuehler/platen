import type { PhotoSocial } from '@platen/shared';
import { bubblesFor, nameOf } from '../lib/activityFeed';
import { Avatar } from './Avatar';
import './PhotoBubbles.css';

/**
 * What people said about a photo of a shared album, floating over the bottom
 * of it: the caption it was added with and the newest comment, each in a
 * bubble of dark glass with whoever said it. Nothing said, nothing shown.
 *
 * Meant to lie inside the viewer's stage: a swipe, a pinch or the wheel that
 * starts on a bubble reaches the stage as it would from the photo. Only a
 * click is the bubble's own, and opens the comments.
 */
export function PhotoBubbles({
  assetId,
  social,
  self,
  overVideo,
  onOpen,
}: {
  assetId: string;
  social: PhotoSocial | undefined;
  /** Your own account's id: you are "You". */
  self: string | undefined;
  overVideo: boolean;
  onOpen: () => void;
}) {
  const { shown, more } = bubblesFor(social);
  if (shown.length === 0) return null;

  return (
    <div className={`photo-bubbles${overVideo ? ' is-over-video' : ''}`} key={assetId}>
      {shown.map((bubble) => (
        <button key={bubble.id} type="button" className="photo-bubble" onClick={onOpen}>
          <Avatar name={bubble.user?.name} id={bubble.user?.id} size={30} />
          <span className="photo-bubble-words">
            <span className="photo-bubble-name">{nameOf(bubble.user, self)}</span>
            <span className="photo-bubble-text">{bubble.text}</span>
          </span>
        </button>
      ))}
      {more > 0 && (
        <button type="button" className="photo-bubbles-more" onClick={onOpen}>
          {more === 1 ? '1 more comment' : `${more} more comments`}
        </button>
      )}
    </div>
  );
}
