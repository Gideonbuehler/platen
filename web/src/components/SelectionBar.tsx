import { IconArchive, IconClose, IconHeart, IconLock, IconPlus, IconRestore, IconTrash, IconUsers } from './Icons';
import './SelectionBar.css';

interface SelectionBarProps {
  count: number;
  onClear: () => void;
  onFavorite?: () => void;
  onArchive?: () => void;
  onAddToAlbum?: () => void;
  onSecure?: () => void;
  /** Out of the secure folder. */
  onMoveOut?: () => void;
  /** On a person's page: these are of someone else. */
  onNotThem?: () => void;
  onDelete?: () => void;
  onRestore?: () => void;
  onDeleteForever?: () => void;
  /** Trash shows restore / delete-forever instead of the usual actions. */
  variant?: 'default' | 'trash';
}

/**
 * Floating action bar for multi-select.
 *
 * It sits over the grid rather than replacing the header so that the photos
 * behind stay visible — the user needs to see what they have selected while
 * deciding what to do with it.
 */
export function SelectionBar({
  count,
  onClear,
  onFavorite,
  onArchive,
  onAddToAlbum,
  onSecure,
  onMoveOut,
  onNotThem,
  onDelete,
  onRestore,
  onDeleteForever,
  variant = 'default',
}: SelectionBarProps) {
  if (count === 0) return null;

  return (
    <div className={`selection-bar glass${onNotThem ? ' is-wide' : ''}`} role="toolbar" aria-label={`${count} selected`}>
      <button type="button" className="btn btn-icon selection-btn" onClick={onClear} aria-label="Clear selection">
        <IconClose size={18} />
      </button>

      <span className="selection-count">
        {count} selected
      </span>

      <div className="selection-actions">
        {variant === 'trash' ? (
          <>
            {onRestore && (
              <button type="button" className="btn selection-action" onClick={onRestore}>
                <IconRestore size={17} />
                Restore
              </button>
            )}
            {onDeleteForever && (
              <button
                type="button"
                className="btn selection-action is-danger"
                onClick={onDeleteForever}
              >
                <IconTrash size={17} />
                Delete forever
              </button>
            )}
          </>
        ) : (
          <>
            {onNotThem && (
              <button type="button" className="btn selection-action" onClick={onNotThem} aria-label="Not them" title="Not them">
                <IconUsers size={17} />
                <span className="selection-label">Not them</span>
              </button>
            )}
            {onFavorite && (
              <button type="button" className="btn selection-action" onClick={onFavorite} aria-label="Favourite" title="Favourite">
                <IconHeart size={17} />
                <span className="selection-label">Favourite</span>
              </button>
            )}
            {onAddToAlbum && (
              <button type="button" className="btn selection-action" onClick={onAddToAlbum} aria-label="Add to album" title="Add to album">
                <IconPlus size={17} />
                <span className="selection-label">Add to album</span>
              </button>
            )}
            {onArchive && (
              <button type="button" className="btn selection-action" onClick={onArchive} aria-label="Archive" title="Archive">
                <IconArchive size={17} />
                <span className="selection-label">Archive</span>
              </button>
            )}
            {onSecure && (
              <button type="button" className="btn selection-action" onClick={onSecure} aria-label="Secure folder" title="Secure folder">
                <IconLock size={17} />
                <span className="selection-label">Secure folder</span>
              </button>
            )}
            {onMoveOut && (
              <button type="button" className="btn selection-action" onClick={onMoveOut} aria-label="Move out" title="Move out">
                <IconRestore size={17} />
                <span className="selection-label">Move out</span>
              </button>
            )}
            {onDelete && (
              <button type="button" className="btn selection-action is-danger" onClick={onDelete} aria-label="Delete" title="Delete">
                <IconTrash size={17} />
                <span className="selection-label">Delete</span>
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
