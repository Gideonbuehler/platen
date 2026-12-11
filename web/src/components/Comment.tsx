import { useState } from 'react';
import type { ActivityUser } from '@platen/shared';
import { isOnlyEmoji, nameOf } from '../lib/activityFeed';
import { Avatar } from './Avatar';
import './AlbumActivity.css';

/** Something someone said: in a shared album's feed, or about one of its photos. */
export function Comment({
  user,
  self,
  body,
  when,
  onDelete,
  onOpen,
  children,
}: {
  user: ActivityUser | null;
  /** Your own account's id: you are "You". */
  self: string | undefined;
  body: string;
  when: string;
  /** For your own, and for any in your album. */
  onDelete?: () => void;
  /** Where tapping it leads: the photo it is about. */
  onOpen?: () => void;
  /** Beside it: the photo it is about. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`comment${open ? ' is-open' : ''}`}
      style={onOpen ? { cursor: 'pointer' } : undefined}
      onClick={onOpen ?? (onDelete ? () => setOpen((current) => !current) : undefined)}
    >
      <Avatar name={user?.name} id={user?.id} size={32} />
      <div className="comment-body">
        <div className="comment-head">
          <span className="activity-name">{nameOf(user, self)}</span>
          <span className="activity-time">{when}</span>
          {onDelete && (
            <button
              type="button"
              className="comment-delete"
              onClick={(event) => {
                event.stopPropagation();
                if (window.confirm('Delete this comment?')) onDelete();
              }}
            >
              Delete
            </button>
          )}
        </div>
        <p className={`activity-said${isOnlyEmoji(body) ? ' is-emoji' : ''}`}>{body}</p>
      </div>
      {children}
    </div>
  );
}
