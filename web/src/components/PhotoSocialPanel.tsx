import { useEffect, useRef, type CSSProperties } from 'react';
import type { PhotoSocial } from '@platen/shared';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import { clockTime, dayLabel, nameOf } from '../lib/activityFeed';
import { REACTIONS } from '../lib/reactions';
import { Avatar } from './Avatar';
import { Comment } from './Comment';
import { IconClose, IconSpinner } from './Icons';
import { SayBox } from './SayBox';
import './PhotoSocialPanel.css';

/** "14:32" today, "Yesterday", "12 March". */
const whenOf = (iso: string): string => {
  const day = dayLabel(iso);
  return day === 'Today' ? clockTime(iso) : day;
};

/**
 * A photo's life in a shared album: who added it, everyone's reactions, and
 * what was said about it (the caption first), with a box to say more.
 */
export function PhotoSocialPanel({
  social,
  failed,
  self,
  ownsAlbum,
  onReact,
  onComment,
  onDeleteComment,
  onClose,
}: {
  social: PhotoSocial | undefined;
  failed: boolean;
  /** Your own account's id. */
  self: string | undefined;
  /** Your album: you can take down anyone's comment. */
  ownsAlbum: boolean;
  onReact: (emoji: string) => void;
  onComment: (body: string) => Promise<unknown>;
  onDeleteComment: (id: string) => void;
  onClose: () => void;
}) {
  const keyboard = useKeyboardInset();
  const list = useRef<HTMLDivElement>(null);
  const count = social?.comments.length ?? 0;

  // At the newest, when it opens, when something is said, and as the keyboard comes up.
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [count, keyboard]);

  const byEmoji = new Map((social?.reactions ?? []).map((reaction) => [reaction.emoji, reaction]));
  const who = (social?.reactions ?? []).map((reaction) => `${reaction.emoji} ${reaction.names.join(', ')}`).join('   ');

  return (
    <>
      <div className="social-scrim" onClick={onClose} />
      <aside
        className={`social-panel${keyboard > 0 ? ' has-keyboard' : ''}`}
        style={{ '--keyboard': `${keyboard}px` } as CSSProperties}
        aria-label="Comments and reactions"
      >
        <header className="social-header">
          {social?.addedBy && <Avatar name={social.addedBy.name} id={social.addedBy.id} size={32} />}
          <div>
            {social?.addedBy && (
              <>
                <span className="activity-name">{nameOf(social.addedBy, self)}</span> added this
                {social.addedAt ? ` · ${whenOf(social.addedAt)}` : ''}
              </>
            )}
          </div>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close comments">
            <IconClose size={20} />
          </button>
        </header>

        <div className="social-reactions">
          {REACTIONS.map((emoji) => {
            const reaction = byEmoji.get(emoji);
            return (
              <button
                key={emoji}
                type="button"
                className={`social-reaction${reaction?.mine ? ' is-mine' : ''}`}
                aria-pressed={reaction?.mine ?? false}
                aria-label={`React ${emoji}${reaction ? `, ${reaction.count} so far` : ''}`}
                onClick={() => onReact(emoji)}
                disabled={!social}
              >
                {emoji}
                {reaction && <span>{reaction.count}</span>}
              </button>
            );
          })}
        </div>
        {who && <p className="social-who">{who}</p>}

        <div ref={list} className="social-comments">
          {!social ? (
            <p className="social-none">{failed ? 'Could not load the comments.' : <IconSpinner size={22} />}</p>
          ) : (
            <>
              {social.caption && (
                <Comment
                  user={social.addedBy}
                  self={self}
                  body={social.caption}
                  when={social.addedAt ? whenOf(social.addedAt) : ''}
                />
              )}
              {social.comments.map((comment) => (
                <Comment
                  key={comment.id}
                  user={comment.user}
                  self={self}
                  body={comment.body}
                  when={whenOf(comment.createdAt)}
                  onDelete={comment.user?.id === self || ownsAlbum ? () => onDeleteComment(comment.id) : undefined}
                />
              ))}
              {count === 0 && !social.caption && <p className="social-none">No comments yet. Say what you think.</p>}
            </>
          )}
        </div>

        <div className="social-say">
          <SayBox placeholder="Add a comment…" label="Add a comment" onSend={onComment} />
        </div>
      </aside>
    </>
  );
}
