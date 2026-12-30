import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Asset } from '@platen/shared';
import { useGridSize } from '../hooks/useGridSize';
import { assetPreviewUrl, assetThumbnailUrl } from '../lib/api';
import { DragSelection } from '../lib/dragSelection';
import { computeLayout, responsiveRowHeight, type LayoutTile } from '../lib/justified';
import { thumbhashDataUrl } from '../lib/thumbhash';
import { IconCheck, IconHeart, IconPlay } from './Icons';
import './PhotoGrid.css';

interface PhotoGridProps {
  assets: Asset[];
  onOpen: (asset: Asset) => void;
  selection: Set<string>;
  onSelectionChange: (next: Set<string>) => void;
  /** Dragging the mouse over photos selects them. Not where nothing can be done with a selection. */
  dragToSelect?: boolean;
  /** Rendered when the list is empty. */
  empty?: React.ReactNode;
  /** Called when the user scrolls near the bottom. */
  onLoadMore?: () => void;
  loadingMore?: boolean;
  /** Public share pages build thumbnail URLs differently. */
  thumbnailUrl?: (asset: Asset) => string;
  /**
   * A sharper image for tiles too big for the 320px thumbnail, at the larger
   * grid sizes. Defaults to the preview, unless `thumbnailUrl` was overridden,
   * in which case big tiles keep using that.
   */
  largeUrl?: (asset: Asset) => string;
  /** Fires with the YYYY-MM-DD of the section currently at the top. */
  onVisibleDateChange?: (date: string) => void;
}

/**
 * How far a scroll goes before the grid works out again which rows to draw.
 * Doing it on every frame redrew every photo on screen sixty times a second;
 * the overscan below hides the difference.
 */
const SCROLL_STEP_PX = 240;

/** A finger resting this long on a photo starts selecting. */
const HOLD_MS = 420;

/** Rows rendered above and below the viewport, to hide scroll latency. */
const OVERSCAN_PX = 900;

/** Tiles bigger than this (CSS px, either side) load the preview instead of the thumbnail. */
const LARGE_TILE_PX = 340;

/** Ctrl+scroll travel per size step; trackpad pinches arrive as many small ones. */
const WHEEL_STEP = 60;

/** How far two fingers spread (or close) per size step on a touch screen. */
const TOUCH_PINCH_STEP = 1.25;

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function PhotoGrid({
  assets,
  onOpen,
  selection,
  onSelectionChange,
  dragToSelect = true,
  empty,
  onLoadMore,
  loadingMore,
  thumbnailUrl: customThumbnailUrl,
  largeUrl,
  onVisibleDateChange,
}: PhotoGridProps) {
  const thumbnailUrl =
    customThumbnailUrl ?? ((asset: Asset) => assetThumbnailUrl(asset.id, asset.updatedAt));
  const largeImageUrl =
    largeUrl ??
    (customThumbnailUrl ? null : (asset: Asset) => assetPreviewUrl(asset.id, asset.updatedAt));
  const { scale, zoomIn, zoomOut } = useGridSize();
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  // The empty state and the grid are different elements; listeners attached
  // below have to move across when the first photos arrive.
  const hasAssets = assets.length > 0;

  // Anchor for shift-click range selection.
  const lastClickedRef = useRef<string | null>(null);

  // --- measurement --------------------------------------------------------
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);

    return () => observer.disconnect();
  }, []);

  // Kept current below; called from the scroll listener.
  const reportRef = useRef<(top: number) => void>(() => {});

  // --- scroll tracking ----------------------------------------------------
  // The window is the scroll container, so the grid stays in normal document
  // flow and the page keeps native scroll behaviour (momentum, scrollbar,
  // find-in-page) instead of a nested overflow div.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const element = containerRef.current;
        if (!element) return;
        const top = Math.max(0, window.scrollY - element.offsetTop);
        reportRef.current(top);
        setScrollTop(Math.floor(top / SCROLL_STEP_PX) * SCROLL_STEP_PX);
        setViewportHeight(window.innerHeight);
      });
    };

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // --- layout -------------------------------------------------------------
  const layout = useMemo(
    () =>
      computeLayout(assets, {
        containerWidth: width,
        targetRowHeight: Math.round(responsiveRowHeight(width) * scale),
        gap: 3,
        headerHeight: 52,
        sectionSpacing: 20,
      }),
    [assets, width, scale],
  );

  // --- size changes keep your place ---------------------------------------
  // Resizing reflows everything, so the same scroll offset would land months
  // away. Find the day that was at the top before and put it back there.
  const previousRef = useRef({ layout, scale });
  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { layout, scale };
    const element = containerRef.current;
    if (previous.scale === scale || !element) return;

    const top = window.scrollY - element.offsetTop;
    if (top <= 0) return;

    const sectionEnd = (sections: typeof layout.sections, index: number, total: number) =>
      sections[index + 1]?.headerTop ?? total;

    let index = 0;
    previous.layout.sections.forEach((section, i) => {
      if (section.headerTop <= top) index = i;
    });
    const anchor = previous.layout.sections[index];
    if (!anchor) return;
    const span = sectionEnd(previous.layout.sections, index, previous.layout.totalHeight) - anchor.headerTop;
    const fraction = (top - anchor.headerTop) / Math.max(1, span);

    const nextIndex = layout.sections.findIndex((section) => section.date === anchor.date);
    const next = layout.sections[nextIndex];
    if (!next) return;
    const nextSpan = sectionEnd(layout.sections, nextIndex, layout.totalHeight) - next.headerTop;
    window.scrollTo({ top: element.offsetTop + next.headerTop + fraction * nextSpan });
  }, [layout, scale]);

  // --- glide to the new size -------------------------------------------------
  // For a moment after the size changes, tiles transition their position and
  // size, so a resize reads as the grid zooming rather than jumping. Only
  // then: the same transition while new pages load would make tiles drift.
  const [resizing, setResizing] = useState(false);
  const lastScale = useRef(scale);
  useEffect(() => {
    if (lastScale.current === scale) return;
    lastScale.current = scale;
    setResizing(true);
    const timer = window.setTimeout(() => setResizing(false), 380);
    return () => window.clearTimeout(timer);
  }, [scale]);

  // --- pinch / Ctrl+scroll to resize ---------------------------------------
  // Trackpad pinches reach the page as wheel events with ctrlKey set. Taking
  // them here stops the browser zooming the whole page instead.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let travel = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      travel += event.deltaY;
      if (travel <= -WHEEL_STEP) {
        travel = 0;
        zoomIn();
      } else if (travel >= WHEEL_STEP) {
        travel = 0;
        zoomOut();
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [zoomIn, zoomOut, hasAssets]);

  // --- two-finger pinch on a touch screen ------------------------------------
  // The grid steps through its sizes while the fingers move, each step
  // gliding into place, rather than the browser magnifying the whole page.
  // `touch-action` in the CSS turns the page zoom off over the grid; Safari
  // also wants its own gesture events cancelled, and older versions the
  // two-finger touchmove.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let from = 0;
    const spread = (touches: TouchList) =>
      Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) from = spread(event.touches);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || from === 0) return;
      event.preventDefault();
      const now = spread(event.touches);
      if (now / from >= TOUCH_PINCH_STEP) {
        from = now;
        zoomIn();
      } else if (now / from <= 1 / TOUCH_PINCH_STEP) {
        from = now;
        zoomOut();
      }
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) from = 0;
    };
    const cancel = (event: Event) => event.preventDefault();

    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', onTouchEnd);
    element.addEventListener('touchcancel', onTouchEnd);
    element.addEventListener('gesturestart', cancel);
    element.addEventListener('gesturechange', cancel);
    return () => {
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchEnd);
      element.removeEventListener('gesturestart', cancel);
      element.removeEventListener('gesturechange', cancel);
    };
  }, [zoomIn, zoomOut, hasAssets]);

  // --- infinite scroll ----------------------------------------------------
  useEffect(() => {
    if (!onLoadMore || loadingMore || layout.totalHeight === 0) return;
    const remaining = layout.totalHeight - (scrollTop + viewportHeight);
    if (remaining < 1200) onLoadMore();
  }, [scrollTop, viewportHeight, layout.totalHeight, onLoadMore, loadingMore]);

  // --- report the section under the top of the viewport -------------------
  // Drives the scrubber's position indicator. Reported only when it actually
  // changes, so a scroll does not re-render the rail on every frame.
  const lastReportedRef = useRef<string | null>(null);
  useEffect(() => {
    const { sections } = layout;
    reportRef.current = (top) => {
      if (!onVisibleDateChange || sections.length === 0) return;
      let low = 0;
      let high = sections.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (sections[middle]!.headerTop <= top + 8) low = middle;
        else high = middle - 1;
      }
      const { date } = sections[low]!;
      if (lastReportedRef.current === date) return;
      lastReportedRef.current = date;
      onVisibleDateChange(date);
    };
    if (containerRef.current) reportRef.current(Math.max(0, window.scrollY - containerRef.current.offsetTop));
  }, [layout, onVisibleDateChange]);

  // --- selection ----------------------------------------------------------
  const toggle = useCallback(
    (asset: Asset, shiftKey: boolean) => {
      const next = new Set(selection);

      if (shiftKey && lastClickedRef.current) {
        // Range select across the flattened, display-ordered list.
        const order = assets.map((a) => a.id);
        const from = order.indexOf(lastClickedRef.current);
        const to = order.indexOf(asset.id);
        if (from !== -1 && to !== -1) {
          const [start, end] = from < to ? [from, to] : [to, from];
          for (let i = start; i <= end; i++) {
            const id = order[i];
            if (id) next.add(id);
          }
          onSelectionChange(next);
          return;
        }
      }

      if (next.has(asset.id)) next.delete(asset.id);
      else next.add(asset.id);

      lastClickedRef.current = asset.id;
      onSelectionChange(next);
    },
    [assets, selection, onSelectionChange],
  );

  // Click and drag: every photo the box touches, on top of what was selected.
  const boxRef = useRef<HTMLDivElement>(null);
  const forDrag = useRef({ layout, selection, onSelectionChange });
  forDrag.current = { layout, selection, onSelectionChange };
  useEffect(() => {
    const element = containerRef.current;
    if (!element || !dragToSelect || !hasAssets) return;
    const drag = new DragSelection(element, () => boxRef.current, () => forDrag.current);
    return () => drag.stop();
  }, [dragToSelect, hasAssets]);

  const selectionMode = selection.size > 0;

  const handleTileClick = useCallback(
    (event: React.MouseEvent, asset: Asset) => {
      // Ctrl/Cmd-click always selects; a plain click only selects once the user
      // has already entered selection mode, so browsing stays a single click.
      if (event.metaKey || event.ctrlKey || event.shiftKey || selectionMode) {
        event.preventDefault();
        toggle(asset, event.shiftKey);
      } else {
        onOpen(asset);
      }
    },
    [selectionMode, toggle, onOpen],
  );

  // The same two functions for the grid's whole life, so that a tile is drawn
  // again only when something about that tile has changed.
  const latest = useRef({ handleTileClick, toggle });
  latest.current = { handleTileClick, toggle };
  const onTileClick = useCallback(
    (event: React.MouseEvent, asset: Asset) => latest.current.handleTileClick(event, asset),
    [],
  );
  const onTileToggle = useCallback(
    (asset: Asset, range: boolean) => latest.current.toggle(asset, range),
    [],
  );

  if (assets.length === 0) {
    return (
      <div ref={containerRef} className="grid-empty">
        {empty}
      </div>
    );
  }

  const visibleTop = scrollTop - OVERSCAN_PX;
  const visibleBottom = scrollTop + viewportHeight + OVERSCAN_PX;

  return (
    <div
      ref={containerRef}
      className={`photo-grid${resizing ? ' is-resizing' : ''}`}
      style={{ height: layout.totalHeight }}
      role="grid"
      aria-label="Photo timeline"
    >
      <div ref={boxRef} className="grid-drag-box" hidden />
      {layout.sections.map((section) => {
        const last = section.tiles[section.tiles.length - 1];
        const sectionBottom = last ? last.top + last.height : section.headerTop + section.headerHeight;

        // Skip whole sections that are nowhere near the viewport.
        if (sectionBottom < visibleTop || section.headerTop > visibleBottom) return null;

        return (
          <div key={section.date}>
            <div className="grid-section-header" style={{ top: section.headerTop }}>
              <h2>{section.label}</h2>
              <span className="grid-section-count">
                {section.tiles.length} {section.tiles.length === 1 ? 'item' : 'items'}
              </span>
            </div>

            {section.tiles.map((tile) => {
              if (tile.top + tile.height < visibleTop || tile.top > visibleBottom) return null;
              return (
                <Tile
                  key={tile.asset.id}
                  tile={tile}
                  selected={selection.has(tile.asset.id)}
                  selectionMode={selectionMode}
                  thumbnailUrl={
                    largeImageUrl && Math.max(tile.width, tile.height) > LARGE_TILE_PX
                      ? largeImageUrl(tile.asset)
                      : thumbnailUrl(tile.asset)
                  }
                  onClick={onTileClick}
                  onToggleSelect={onTileToggle}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

interface TileProps {
  tile: LayoutTile;
  selected: boolean;
  selectionMode: boolean;
  thumbnailUrl: string;
  onClick: (event: React.MouseEvent, asset: Asset) => void;
  onToggleSelect: (asset: Asset, range: boolean) => void;
}

const Tile = memo(function Tile({ tile, selected, selectionMode, thumbnailUrl, onClick, onToggleSelect }: TileProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const { asset } = tile;

  const pending = asset.thumbStatus === 'pending';
  // The photo's colours, blurred, behind the tile until its thumbnail fades in.
  const blur = useMemo(() => thumbhashDataUrl(asset.thumbhash), [asset.thumbhash]);

  // A thumbnail served from cache — or from a NAS on the same LAN — can finish
  // decoding before React attaches onLoad, in which case the event never fires
  // and the tile would stay at opacity 0 forever. Check completeness on mount
  // as well as listening for the event.
  useEffect(() => {
    const image = imageRef.current;
    if (image?.complete) {
      if (image.naturalWidth > 0) setLoaded(true);
      else setFailed(true);
    }
  }, [thumbnailUrl]);

  // Press and hold to select, as in the app. The click that follows the finger
  // lifting would open the photo, so it is swallowed.
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const held = useRef(false);
  const endHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useEffect(() => endHold, []);

  return (
    <div
      className={`grid-tile${selected ? ' is-selected' : ''}`}
      style={{
        top: tile.top,
        left: tile.left,
        width: tile.width,
        height: tile.height,
        ...(blur && { backgroundImage: `url(${blur})`, backgroundSize: 'cover', backgroundPosition: 'center' }),
      }}
      onPointerDown={(event) => {
        held.current = false;
        endHold();
        if (event.pointerType !== 'touch' || !event.isPrimary) return;
        hold.current = {
          x: event.clientX,
          y: event.clientY,
          timer: window.setTimeout(() => {
            hold.current = null;
            held.current = true;
            navigator.vibrate?.(12);
            onToggleSelect(asset, false);
          }, HOLD_MS),
        };
      }}
      onPointerMove={(event) => {
        if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 8) endHold();
      }}
      onPointerUp={endHold}
      onPointerCancel={endHold}
      onContextMenu={(event) => {
        // Android's own menu for a held picture.
        if (held.current || hold.current) event.preventDefault();
      }}
      onClick={(event) => {
        if (held.current) held.current = false;
        else onClick(event, asset);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick(event as unknown as React.MouseEvent, asset);
        }
      }}
      role="gridcell"
      tabIndex={0}
      aria-selected={selected}
      aria-label={asset.originalFilename}
    >
      {!loaded && !failed && !blur && <div className="grid-tile-placeholder skeleton" />}

      {failed || pending ? (
        <div className="grid-tile-fallback" title={pending ? 'Still processing' : 'Preview unavailable'}>
          <span>{pending ? 'Processing' : 'No preview'}</span>
        </div>
      ) : (
        <img
          ref={imageRef}
          src={thumbnailUrl}
          alt={asset.originalFilename}
          decoding="async"
          draggable={false}
          className={loaded ? 'is-loaded' : ''}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}

      <div className="grid-tile-scrim" />

      {asset.type === 'video' && (
        <div className="grid-tile-video">
          <IconPlay size={13} />
          {asset.durationMs ? <span>{formatDuration(asset.durationMs)}</span> : null}
        </div>
      )}

      {asset.isFavorite && (
        <div className="grid-tile-favorite">
          <IconHeart size={15} filled />
        </div>
      )}

      <button
        type="button"
        className={`grid-tile-check${selected ? ' is-checked' : ''}${selectionMode ? ' is-visible' : ''}`}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          onToggleSelect(asset, event.shiftKey);
        }}
        aria-label={selected ? 'Deselect' : 'Select'}
      >
        <IconCheck size={13} />
      </button>
    </div>
  );
});
