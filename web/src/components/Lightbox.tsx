import { useCallback, useEffect, useRef, useState } from 'react';
import type { Asset, AssetExif } from '@platen/shared';
import { assetDownloadUrl, assetLiveDownloadUrl, assetMotionUrl, assetOriginalUrl, assetPreviewUrl } from '../lib/api';
import { LivePhoto } from './LivePhoto';
import { captureWallClock, formatCaptureTime } from '../lib/justified';
import { usePhotoSocial } from '../hooks/usePhotoSocial';
import { useViewerSwipe } from '../hooks/useViewerSwipe';
import { useZoomPan } from '../hooks/useZoomPan';
import { REACTIONS } from '../lib/reactions';
import { FaceOverlay, FacesPanel } from './FacesPanel';
import { AddToAlbumDialog } from './AddToAlbumDialog';
import {
  IconAddToAlbum,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconComment,
  IconDownload,
  IconHeart,
  IconInfo,
  IconSpinner,
  IconTrash,
  IconUsers,
} from './Icons';
import { PhotoBubbles } from './PhotoBubbles';
import { PhotoSocialPanel } from './PhotoSocialPanel';
import './Lightbox.css';

interface LightboxProps {
  assets: Asset[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onToggleFavorite?: (asset: Asset) => void;
  onDelete?: (asset: Asset) => void;
  /** Share pages swap in public URLs and hide the owner-only actions. */
  previewUrl?: (asset: Asset) => string;
  originalUrl?: (asset: Asset) => string;
  downloadUrl?: (asset: Asset) => string;
  readOnly?: boolean;
  /** Not from the secure folder or a locked album. */
  canAddToAlbum?: boolean;
  allowDownload?: boolean;
  /**
   * The shared album the photos are in, seen by an account that is in it:
   * what people said about each floats over it, and it takes reactions and
   * comments.
   */
  album?: { id: string; ownsAlbum: boolean; self: string | undefined };
  /** Open with the comments showing (from a comment in the album's feed). */
  startWithComments?: boolean;
}

/** "Lisbon, Portugal"; Singapore is its own city, and is said once. */
function placeLine({ city, state, country }: AssetExif): string {
  return [...new Set([city, state, country])].filter(Boolean).join(', ');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function Lightbox({
  assets,
  index,
  onIndexChange,
  onClose,
  onToggleFavorite,
  onDelete,
  previewUrl = (asset) => assetPreviewUrl(asset.id, asset.updatedAt),
  originalUrl = (asset) => assetOriginalUrl(asset.id, asset.updatedAt),
  downloadUrl = (asset) =>
    asset.motionPhoto
      ? assetLiveDownloadUrl(asset.id, asset.updatedAt)
      : assetDownloadUrl(asset.id, asset.updatedAt),
  readOnly = false,
  canAddToAlbum = true,
  allowDownload = true,
  album,
  startWithComments = false,
}: LightboxProps) {
  const [showInfo, setShowInfo] = useState(false);
  // By photo: the ones either side load as they wait to be swiped to.
  const [loadedIds, setLoadedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Everything but the photo, put away by a tap on it.
  const [bare, setBare] = useState(false);
  const [showComments, setShowComments] = useState(startWithComments);
  const [reacting, setReacting] = useState(false);

  // The photo to put in an album, and the last one that was.
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const zoom = useZoomPan(stageRef);

  const [wantOriginal, setWantOriginal] = useState(false);
  const [showFaces, setShowFaces] = useState(false);

  const asset = assets[index];
  const loaded = asset !== undefined && loadedIds.has(asset.id);
  const markLoaded = useCallback(
    (id: string) => setLoadedIds((current) => (current.has(id) ? current : new Set(current).add(id))),
    [],
  );

  const { social, isError: socialFailed, react, comment, removeComment } = usePhotoSocial(album?.id, asset?.id, [
    assets[index + 1]?.id,
    assets[index - 1]?.id,
  ]);
  const myReaction = social?.reactions.find((reaction) => reaction.mine)?.emoji;
  const reactionCount = social?.reactions.reduce((sum, reaction) => sum + reaction.count, 0) ?? 0;
  const tryTo = (action: Promise<unknown>, failure: string) => {
    action.catch((error: unknown) => window.alert(error instanceof Error ? error.message : failure));
  };

  /**
   * Formats a browser can actually paint.
   *
   * Swapping in the original at high zoom only helps when the browser can
   * decode it. Camera RAW and HEIC cannot be rendered by any browser, so for
   * those the 1600px preview already is the highest resolution available and
   * requesting the original just yields a broken image.
   */
  const stillRef = useRef<HTMLImageElement | null>(null);
  const originalIsDisplayable = /^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(asset?.mimeType ?? '');

  // Past roughly 1.5x the preview has no more detail to give, so the
  // full-resolution original is swapped in. Loading it up front would mean
  // pulling a 60 MP file every time someone glances at a photo.
  useEffect(() => {
    if (zoom.state.scale >= 1.5 && originalIsDisplayable) setWantOriginal(true);
  }, [zoom.state.scale, originalIsDisplayable]);


  // An asset whose derivatives never generated has no preview to fetch. Showing
  // that up front beats a spinner that never resolves, which is what a missing
  // preview looked like before.
  const derivativesMissing = asset?.thumbStatus === 'failed' || asset?.thumbStatus === 'pending';

  const goTo = useCallback(
    (next: number) => {
      if (next < 0 || next >= assets.length) return;
      setFailed(false);
      setReacting(false);
      zoom.reset();
      setWantOriginal(false);
      onIndexChange(next);
    },
    [assets.length, onIndexChange, zoom],
  );

  // --- touch --------------------------------------------------------------
  const { onPointerDown: onSwipeStart, touched } = useViewerSwipe({
    viewer: dialogRef,
    track: trackRef,
    zoomed: zoom.isZoomed,
    canPage: (by) => index + by >= 0 && index + by < assets.length,
    onPage: (by) => goTo(index + by),
    onClose,
    onTap: () => {
      if (reacting) setReacting(false);
      else setBare((current) => !current);
    },
    onDoubleTap: (x, y) => {
      if (asset?.type === 'image') zoom.toggleAt(x, y);
    },
  });
  // Browsers that send a double click after a double tap would undo the zoom.
  const byTouch = useRef(false);

  // --- keyboard -----------------------------------------------------------
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (adding) {
        if (event.key === 'Escape') setAdding(null);
        return;
      }
      // Writing a comment: the letters and arrows are the comment's.
      const writing = event.target instanceof HTMLElement && event.target.matches('input, textarea');
      if (writing && event.key !== 'Escape') return;
      switch (event.key) {
        case 'Escape':
          if (showComments) {
            setShowComments(false);
            break;
          }
          // Back out of zoom first; closing from a zoomed-in state loses the
          // position with no way to get it back.
          if (zoom.isZoomed) zoom.reset();
          else onClose();
          break;
        case 'ArrowLeft':
          // While zoomed the arrows pan rather than change photo.
          if (!zoom.isZoomed) goTo(index - 1);
          break;
        case 'ArrowRight':
          if (!zoom.isZoomed) goTo(index + 1);
          break;
        case '0':
          zoom.reset();
          break;
        case '+':
        case '=':
          zoom.zoomIn();
          break;
        case '-':
        case '_':
          zoom.zoomOut();
          break;
        case 'i':
          setShowInfo((v) => !v);
          break;
        case 'c':
          if (album) setShowComments((v) => !v);
          break;
        case 'f':
          if (asset && onToggleFavorite) onToggleFavorite(asset);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, goTo, onClose, asset, onToggleFavorite, zoom, album, showComments, adding]);

  // Lock the page behind the overlay, and restore the exact scroll position on
  // close — otherwise closing a lightbox halfway down a long timeline throws
  // the user back to the top.
  useEffect(() => {
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  /**
   * Move focus into the overlay, and put it back where it was on close.
   *
   * Without this, focus stays on the grid tile underneath: Tab walks through
   * the hidden timeline instead of the viewer's own controls, a screen reader
   * keeps reading the page behind, and keystrokes land on whatever the browser
   * still considers focused.
   */
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    return () => {
      // Only restore if the element is still in the document — the photo it
      // belonged to may have just been deleted.
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, []);

  /** Keeps Tab inside the dialog while it is open. */
  const onTabKey = useCallback((event: React.KeyboardEvent) => {
    if (event.key !== 'Tab') return;

    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;

    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  // Warm the neighbours so arrowing through feels instant.
  useEffect(() => {
    for (const offset of [1, -1]) {
      const neighbour = assets[index + offset];
      if (neighbour && neighbour.type === 'image') {
        const image = new Image();
        image.src = previewUrl(neighbour);
      }
    }
  }, [index, assets, previewUrl]);

  if (!asset) return null;

  const wallClock = captureWallClock(asset.takenAt, asset.takenAtOffset);
  const dateLabel = wallClock.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <div
      ref={dialogRef}
      className={`lightbox${bare ? ' is-bare' : ''}${album ? ' has-album' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={asset.originalFilename}
      tabIndex={-1}
      onKeyDown={onTabKey}
    >
      <div className="lightbox-backdrop" onClick={onClose} />

      {adding && (
        <AddToAlbumDialog
          assetIds={[adding]}
          onClose={() => setAdding(null)}
          onDone={() => {
            setAdded(adding);
            setAdding(null);
          }}
        />
      )}

      <header className="lightbox-header">
        <button type="button" className="btn btn-icon lightbox-btn" onClick={onClose} aria-label="Close">
          <IconClose size={20} />
        </button>

        <div className="lightbox-title">
          <span className="lightbox-filename">
            {wallClock.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}
          </span>
          <span className="lightbox-position">
            {wallClock.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })}
            {' · '}
            {(index + 1).toLocaleString()} of {assets.length.toLocaleString()}
            {zoom.isZoomed && ` · ${Math.round(zoom.state.scale * 100)}%`}
          </span>
        </div>

        <div className="lightbox-actions">
          {asset.type === 'image' && (
            <div className="lightbox-zoom" role="group" aria-label="Zoom">
              <button
                type="button"
                className="btn btn-icon lightbox-btn"
                onClick={zoom.zoomOut}
                disabled={!zoom.isZoomed}
                aria-label="Zoom out"
                title="Zoom out (-)"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M8 11h6M20 20l-4-4" />
                </svg>
              </button>
              <button
                type="button"
                className="btn btn-icon lightbox-btn"
                onClick={zoom.zoomIn}
                disabled={!zoom.canZoomIn}
                aria-label="Zoom in"
                title="Zoom in (+). Scroll, pinch or double-click also zoom."
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M8 11h6M11 8v6M20 20l-4-4" />
                </svg>
              </button>
            </div>
          )}

          {!readOnly && onToggleFavorite && (
            <button
              type="button"
              className={`btn btn-icon lightbox-btn${asset.isFavorite ? ' is-active' : ''}`}
              onClick={() => onToggleFavorite(asset)}
              aria-label={asset.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
            >
              <IconHeart size={20} filled={asset.isFavorite} />
            </button>
          )}

          {/* Only your own can go in an album. */}
          {!readOnly && canAddToAlbum && (!album || asset.ownerId === album.self) && (
            <button
              type="button"
              className={`btn btn-icon lightbox-btn${added === asset.id ? ' is-active' : ''}`}
              onClick={() => setAdding(asset.id)}
              aria-label={added === asset.id ? 'Added. Add to another album' : 'Add to album'}
              title="Add to album"
            >
              {added === asset.id ? <IconCheck size={20} /> : <IconAddToAlbum size={20} />}
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              className={`btn btn-icon lightbox-btn${showFaces ? ' is-active' : ''}`}
              onClick={() => setShowFaces((v) => !v)}
              aria-label="Show faces"
            >
              <IconUsers size={20} />
            </button>
          )}

          <button
            type="button"
            className={`btn btn-icon lightbox-btn${showInfo ? ' is-active' : ''}`}
            onClick={() => setShowInfo((v) => !v)}
            aria-label="Photo details"
          >
            <IconInfo size={20} />
          </button>

          {allowDownload && (
            <a
              className="btn btn-icon lightbox-btn"
              href={downloadUrl(asset)}
              download={asset.originalFilename}
              aria-label="Download original"
            >
              <IconDownload size={20} />
            </a>
          )}

          {!readOnly && onDelete && (
            <button
              type="button"
              className="btn btn-icon lightbox-btn"
              onClick={() => onDelete(asset)}
              aria-label="Move to trash"
            >
              <IconTrash size={20} />
            </button>
          )}
        </div>
      </header>

      <div className="lightbox-stage">
        {index > 0 && !zoom.isZoomed && (
          <button
            type="button"
            className="lightbox-nav lightbox-nav-prev"
            onClick={() => goTo(index - 1)}
            aria-label="Previous"
          >
            <IconChevronLeft size={26} />
          </button>
        )}

        <div
          ref={stageRef}
          className={`lightbox-media${zoom.isZoomed ? ' is-zoomed' : ''}${zoom.panning ? ' is-panning' : ''}`}
          onWheel={zoom.handlers.onWheel}
          onPointerDown={(event) => {
            byTouch.current = event.pointerType === 'touch';
            onSwipeStart(event);
            zoom.handlers.onPointerDown(event);
          }}
          onDoubleClick={(event) => {
            if (!byTouch.current) zoom.handlers.onDoubleClick(event);
          }}
        >
          {/* The photos either side lie next to this one once a finger has
              touched it, so there is something there to swipe to. A photo
              keeps its element as it takes the middle, so it never blinks. */}
          <div ref={trackRef} className="lightbox-track">
            {[index - 1, index, index + 1].map((at) => {
              const page = assets[at];
              if (!page || (at !== index && !touched)) return null;
              if (at !== index) {
                return (
                  <div key={page.id} className={`lightbox-page ${at < index ? 'is-previous' : 'is-next'}`} aria-hidden="true">
                    <img
                      src={previewUrl(page)}
                      alt=""
                      className={loadedIds.has(page.id) ? 'is-loaded' : ''}
                      onLoad={() => markLoaded(page.id)}
                      draggable={false}
                    />
                  </div>
                );
              }
              return (
                <div key={page.id} className="lightbox-page">
                  {page.type === 'video' ? (
                    <video
                      src={originalUrl(page)}
                      poster={previewUrl(page)}
                      controls
                      autoPlay
                      playsInline
                      onLoadedData={() => markLoaded(page.id)}
                    />
                  ) : failed || derivativesMissing ? (
                    <div className="lightbox-unavailable">
                      <h3>{page.thumbStatus === 'pending' ? 'Still processing' : 'No preview available'}</h3>
                      <p>
                        {page.thumbStatus === 'pending'
                          ? 'This photo is still being processed. It will appear shortly.'
                          : 'A preview could not be generated for this file, but the original is stored safely and can still be downloaded.'}
                      </p>
                      {allowDownload && (
                        <a className="btn btn-secondary" href={downloadUrl(page)} download={page.originalFilename}>
                          <IconDownload size={17} />
                          Download original
                        </a>
                      )}
                    </div>
                  ) : (
                    <>
                    <img
                      // The neighbour prefetch below means a preview is usually
                      // in the cache already, so its load event can fire before
                      // React attaches a handler. Said once only: this runs at
                      // every render, and asking for another each time can
                      // go round until React gives up on the page.
                      ref={(image) => {
                        stillRef.current = image;
                        if (image?.complete && image.naturalWidth > 0 && !loadedIds.has(page.id)) markLoaded(page.id);
                      }}
                      src={wantOriginal ? originalUrl(page) : previewUrl(page)}
                      alt={page.originalFilename}
                      className={loaded ? 'is-loaded' : ''}
                      onLoad={() => markLoaded(page.id)}
                      onError={() => {
                        // Falling back rather than failing: the preview is known
                        // good, and only the higher-resolution swap went wrong.
                        if (wantOriginal) setWantOriginal(false);
                        else setFailed(true);
                      }}
                      draggable={false}
                      style={{
                        transform: `translate3d(${zoom.state.x}px, ${zoom.state.y}px, 0) scale(${zoom.state.scale})`,
                        // Transition only when settling back, never while dragging,
                        // or panning lags a frame behind the pointer.
                        transition: zoom.panning ? 'none' : undefined,
                      }}
                    />
                    {/* Not on public share pages, which serve no clips. */}
                    {page.motionPhoto && !readOnly && loaded && !zoom.isZoomed && (
                      <LivePhoto url={assetMotionUrl(page.id)} still={stillRef} />
                    )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {asset.type === 'image' && !loaded && !failed && !derivativesMissing && (
            <div className="lightbox-loading">
              <IconSpinner size={30} />
            </div>
          )}
          {asset.type === 'image' && showFaces && !zoom.isZoomed && (
            <div className="lightbox-face-layer">
              <FaceOverlay assetId={asset.id} visible={showFaces} />
            </div>
          )}

          {album && !zoom.isZoomed && !reacting && !showComments && !bare && (
            <PhotoBubbles
              assetId={asset.id}
              social={social}
              self={album.self}
              overVideo={asset.type === 'video'}
              onOpen={() => setShowComments(true)}
            />
          )}
        </div>

        {index < assets.length - 1 && !zoom.isZoomed && (
          <button
            type="button"
            className="lightbox-nav lightbox-nav-next"
            onClick={() => goTo(index + 1)}
            aria-label="Next"
          >
            <IconChevronRight size={26} />
          </button>
        )}
      </div>

      {album && (
        <footer className="lightbox-social">
          {reacting && (
            <div className="lightbox-tray" role="group" aria-label="React to this photo">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className={emoji === myReaction ? 'is-mine' : ''}
                  aria-label={`React ${emoji}`}
                  aria-pressed={emoji === myReaction}
                  onClick={() => {
                    setReacting(false);
                    tryTo(react(emoji), 'Could not react.');
                  }}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <div className="lightbox-social-bar">
            <button type="button" onClick={() => setReacting((open) => !open)} aria-expanded={reacting} disabled={!social}>
              {myReaction ? <span className="lightbox-social-emoji">{myReaction}</span> : <IconHeart size={20} />}
              <span>{reactionCount > 0 ? reactionCount : 'React'}</span>
            </button>
            <button type="button" onClick={() => setShowComments(true)}>
              <IconComment size={20} />
              <span>{social && social.comments.length > 0 ? social.comments.length : 'Comment'}</span>
            </button>
          </div>
        </footer>
      )}

      {album && showComments && (
        <PhotoSocialPanel
          key={asset.id}
          social={social}
          failed={socialFailed}
          self={album.self}
          ownsAlbum={album.ownsAlbum}
          onReact={(emoji) => tryTo(react(emoji), 'Could not react.')}
          onComment={comment}
          onDeleteComment={(id) => tryTo(removeComment(id), 'Could not delete it.')}
          onClose={() => setShowComments(false)}
        />
      )}

      {showInfo && (
        <aside className="lightbox-info">
          <div className="lightbox-info-head">
            <h3>Details</h3>
            <button type="button" className="btn btn-icon btn-ghost" onClick={() => setShowInfo(false)} aria-label="Close details">
              <IconClose size={18} />
            </button>
          </div>

          <dl>
            {!readOnly && <FacesPanel assetId={asset.id} />}

            <div>
              <dt>Taken</dt>
              <dd>
                {dateLabel}
                <br />
                <span className="lightbox-muted">
                  {formatCaptureTime(asset.takenAt, asset.takenAtOffset)}
                  {asset.takenAtOffset ? ` (UTC${asset.takenAtOffset})` : ''}
                </span>
              </dd>
            </div>

            <div>
              <dt>File</dt>
              <dd>
                {asset.originalFilename}
                <br />
                <span className="lightbox-muted">
                  {formatBytes(asset.fileSize)}
                  {asset.width && asset.height ? ` · ${asset.width} × ${asset.height}` : ''}
                </span>
                {asset.motionPhoto && !readOnly && (
                  <>
                    <br />
                    Download only the{' '}
                    <a href={assetDownloadUrl(asset.id, asset.updatedAt)} download>
                      photo
                    </a>{' '}
                    or the{' '}
                    <a href={assetMotionUrl(asset.id, true)} download>
                      video
                    </a>
                  </>
                )}
              </dd>
            </div>

            {asset.exif?.make && (
              <div>
                <dt>Camera</dt>
                <dd>
                  {asset.exif.make} {asset.exif.model}
                  {asset.exif.lens && (
                    <>
                      <br />
                      <span className="lightbox-muted">{asset.exif.lens}</span>
                    </>
                  )}
                </dd>
              </div>
            )}

            {(asset.exif?.fNumber || asset.exif?.exposureTime || asset.exif?.iso) && (
              <div>
                <dt>Exposure</dt>
                <dd className="lightbox-exposure">
                  {asset.exif.fNumber && <span>ƒ/{asset.exif.fNumber}</span>}
                  {asset.exif.exposureTime && <span>{asset.exif.exposureTime}s</span>}
                  {asset.exif.iso && <span>ISO {asset.exif.iso}</span>}
                  {asset.exif.focalLength && <span>{Math.round(asset.exif.focalLength)}mm</span>}
                </dd>
              </div>
            )}

            {asset.exif?.latitude != null && asset.exif?.longitude != null && (
              <div>
                <dt>Location</dt>
                <dd>
                  {asset.exif.country && (
                    <>
                      {placeLine(asset.exif)}
                      <br />
                    </>
                  )}
                  <a
                    className="lightbox-link"
                    href={`https://www.openstreetmap.org/?mlat=${asset.exif.latitude}&mlon=${asset.exif.longitude}#map=15/${asset.exif.latitude}/${asset.exif.longitude}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {asset.exif.latitude.toFixed(5)}, {asset.exif.longitude.toFixed(5)}
                  </a>
                </dd>
              </div>
            )}
          </dl>
        </aside>
      )}
    </div>
  );
}
