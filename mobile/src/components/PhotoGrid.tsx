import { Ionicons } from '@expo/vector-icons';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ForwardedRef,
} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  findNodeHandle,
  PixelRatio,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  useAnimatedRef,
  useAnimatedStyle,
  useEvent,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { atPinchLimit, pinchStep, tileSizeFor, wantsPreview } from '../lib/gridColumns';
import {
  buildRows,
  dayLabel,
  daysToCome,
  expectedDayAt,
  expectedHeight,
  monthLabel,
  rowAt,
  rowOffsets,
  type DayCount,
  type GridRow,
} from '../lib/gridRows';
import { dockFollows } from '../lib/dock';
import { setGridColumns, useGridColumns } from '../lib/gridSize';
import { isLocalOnly } from '../lib/gallery';
import { onGalleryChange } from '../lib/galleryChanges';
import { haptic } from '../lib/nativeMedia';
import { setGridSelecting } from '../lib/selectionMode';
import {
  clearTileLocator,
  clearTileOpener,
  rememberAspect,
  setOpening,
  setTileLocator,
  setTileOpener,
  useIsHiddenTile,
  type Rect,
} from '../lib/zoomTransition';
import { assetAtPoint, dragSelection, type DragMode } from '../lib/gridSelection';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { noteGridBusy } from '../lib/thumbnailCache';
import { mediaSource, type MediaAuth } from '../lib/mediaSource';
import { thumbhashSource } from '../lib/thumbhash';
import { useSession } from '../lib/session';
import { applyStacks, expandStacks, type Stack } from '../lib/stackPlan';
import { setViewerAlbum, setViewerAssets, setViewerStacks, type ViewerAlbum } from '../lib/viewer';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Asset } from '../types';
import { GridScrubber, HIDDEN_ABOVE, NO_LABEL, type ScrubLabel } from './GridScrubber';
import { useTabBarBottom } from './GlassTabBar';
import { SelectionBar } from './SelectionBar';
import { duration, easeOut } from '../lib/motion';
import { imageCache } from '../lib/unlocks';

const GAP = 2;
/** Day headers have a fixed height too, so every row's position is known. */
const HEADER_HEIGHT = 52;
/** The scrollbar appears once the grid is this many screens long. */
const SCRUBBER_MIN_SCREENS = 3;
/** How far the grid stretches with the fingers while the next layout is on its way. */
const PINCH_MIN = 0.5;
const PINCH_MAX = 2.2;
/** Dragging a selection this close to the top or bottom scrolls the grid. */
const EDGE_ZONE = 64;
const EDGE_SPEED = 14;
/** Room the selection bar takes at the bottom of a screen with no tab bar. */
const SELECTION_BAR_SPACE = 72;
/** A selected photo draws back this far from its neighbours, behind a frame. */
const SELECTED_FRAME = 7;
/**
 * How far past the screen rows are drawn ahead of the fingers, in points:
 * about a screen, so a fling lands on photos that are already there.
 */
const DRAW_DISTANCE = 900;

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface PhotoGridProps {
  assets: Asset[];
  /**
   * The server's count of photos per day for the whole list, while it is
   * still loading: the grid is as tall as it will be from the start, so the
   * scrollbar spans everything and does not slide back as more arrives.
   */
  expectedDays?: DayCount[] | null;
  loading?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onEndReached?: () => void;
  loadingMore?: boolean;
  /** Rendered in place of the grid when there is nothing to show. */
  empty?: React.ReactNode;
  header?: React.ReactNode;
  /** Grouped by day by default; off for search results, which are ranked. */
  groupByDate?: boolean;
  /** Room at the bottom for the floating tab bar, on screens that have one. */
  bottomSpace?: number;
  /** Room at the top for the status bar, on screens whose photos scroll under it. */
  topSpace?: number;
  /** Told how far it is scrolled, on the UI thread, for something that moves with it. */
  scroll?: SharedValue<number>;
  /** Long-press to select is on unless a screen turns it off. */
  selectable?: boolean;
  /** Showing an album the person can change: selecting offers taking photos out of it. */
  album?: { id: string; name: string; onRemoved: (ids: string[]) => void };
  /** Showing the secure folder, or what was deleted from it. */
  secure?: { trashed: boolean };
  /**
   * Draw photos from the phone's own files even when Platen has them, as when
   * the server cannot be reached. Otherwise a photo on both is drawn from
   * Platen's small thumbnail: a camera original is megabytes to decode for a
   * tile a hundred points wide, and a screenful of them is what made the grid
   * crawl when it jumped.
   */
  preferPhoneFiles?: boolean;
  /**
   * Lookalikes to show as one photo each, the rest behind it (Photos only).
   * Opening a stack's photo pages through all of it.
   */
  stacks?: Stack[] | null;
  /** The shared album these photos are, for the viewer's reactions and comments. */
  viewerAlbum?: ViewerAlbum | null;
  /**
   * Picking photos (to add to an album): a tap selects rather than opens, and
   * a button takes the selection. `pickLabel` names what it does.
   */
  onPick?: (assets: Asset[]) => void;
  pickLabel?: (count: number) => string;
}

type Styles = ReturnType<typeof makeStyles>;

/**
 * One photo. Memoised: scrolling and loading more pages must not re-render
 * tiles whose photo, size and sign-in have not changed.
 */
const Tile = memo(function Tile({
  asset,
  size,
  last,
  auth,
  derivative,
  selecting,
  selected,
  fromPhone,
  stackCount,
  onPress,
  onPressIn,
  styles,
}: {
  asset: Asset;
  size: number;
  last: boolean;
  auth: MediaAuth | null;
  derivative: 'thumbnail' | 'preview';
  selecting: boolean;
  selected: boolean;
  /** Draw the phone's own file rather than Platen's thumbnail. */
  fromPhone: boolean;
  /** How many photos this one stands for, when it is the top of a stack. */
  stackCount?: number;
  onPress: (id: string) => void;
  /** A finger came down: a tap may follow, so the full-size photo starts loading. */
  onPressIn: (id: string) => void;
  styles: Styles;
}) {
  // Its photo is on its way to or from the viewer: the tile stands empty meanwhile.
  const hidden = useIsHiddenTile(asset.id);
  const onPhone = fromPhone && !!asset.local;
  return (
    <Pressable
      onPress={() => onPress(asset.id)}
      onPressIn={() => onPressIn(asset.id)}
      // No gap after the last tile of a row, so a row fills the width exactly.
      style={{ width: size, height: size, marginRight: last ? 0 : GAP, opacity: hidden ? 0 : 1 }}
      accessibilityState={selecting ? { selected } : undefined}
    >
      {/* The photo's colours, blurred, at once: what a fast fling or a slow
          connection shows until the thumbnail arrives and fades in over it.
          An Image of its own, not the photo's placeholder, so a recycled tile
          never shows the previous photo's blur (see lib/thumbhash). */}
      <Image
        source={thumbhashSource(asset.thumbhash, onPhone)}
        style={styles.tile}
        contentFit="cover"
        cachePolicy="memory"
        recyclingKey={asset.id}
      />
      <Image
          // The phone's own file when it has one: no download, and there offline.
          source={
            fromPhone && asset.local
              ? { uri: asset.local.uri }
              : mediaSource(auth, `/assets/${asset.id}/${derivative}`, asset.updatedAt)
          }
          onError={fromPhone ? undefined : retryMediaAuth}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={160}
          cachePolicy={imageCache()}
          // Tiles on screen first, ahead of photos fetched in the background.
          priority="high"
          recyclingKey={asset.id}
          onLoad={(event) => rememberAspect(asset.id, event.source.width, event.source.height)}
        />

      {asset.type === 'video' && (
        <View style={styles.videoBadge}>
          <Text style={styles.videoBadgeText}>
            {asset.durationMs ? formatDuration(asset.durationMs) : 'Video'}
          </Text>
        </View>
      )}

      {asset.isFavorite && <View style={styles.favouriteDot} />}

      {stackCount !== undefined && (
        <View style={styles.stackBadge} accessibilityLabel={`Stack of ${stackCount} lookalikes`}>
          <Ionicons name="layers" size={11} color="#fff" />
          <Text style={styles.stackBadgeText}>{stackCount}</Text>
        </View>
      )}

      {asset.local && !asset.local.backedUp && (
        <View style={styles.notBackedUp} accessibilityLabel="Not backed up yet">
          <Ionicons name="cloud-offline-outline" size={12} color="#fff" />
        </View>
      )}

      {/* Keyed by photo: a recycled tile must not animate the last photo's tick away. */}
      {selecting && <SelectionMarks key={asset.id} selected={selected} styles={styles} />}
    </Pressable>
  );
});

/**
 * A tile's check circle, and the frame that draws a selected photo back from
 * its neighbours. Only there while selecting: a tile otherwise has no
 * animations at all, which is what keeps scrolling smooth with hundreds of
 * tiles mounted.
 */
function SelectionMarks({ selected, styles }: { selected: boolean; styles: Styles }) {
  const picked = useSharedValue(selected ? 1 : 0);
  // Only a change animates. Selection mode mounts these on every tile at once,
  // and a (no-op) animation on each of them was a stutter right as the long
  // press landed, just when a drag-select begins.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    picked.value = withTiming(selected ? 1 : 0, { duration: duration.base, easing: easeOut });
  }, [selected, picked]);
  const frameStyle = useAnimatedStyle(() => ({ borderWidth: picked.value * SELECTED_FRAME }));
  const fillStyle = useAnimatedStyle(() => ({
    opacity: picked.value,
    transform: [{ scale: 0.7 + picked.value * 0.3 }],
  }));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Reanimated.View style={[styles.selectedFrame, frameStyle]} />
      <View style={styles.check}>
        <Reanimated.View style={[styles.checkFill, fillStyle]}>
          <Ionicons name="checkmark" size={14} color="#fff" />
        </Reanimated.View>
      </View>
    </View>
  );
}

/** What the grid hears from the scroll view FlashList draws into. */
interface ScrollHooks {
  /** The scroll view itself, or null as it goes. */
  attach: (node: ScrollView | null) => void;
  contentHeight: (height: number) => void;
}

/**
 * The scroll view under the grid's FlashList, made once per grid.
 *
 * The grid's own, rather than the list's default, so that the scrollbar can
 * hold it directly: it scrolls it from the UI thread and reads its position
 * there, which FlashList itself does not offer on the new architecture.
 */
function makeGridScroller(hooks: { current: ScrollHooks }) {
  return forwardRef(function GridScroller(props: ScrollViewProps, ref: ForwardedRef<ScrollView>) {
    const { onScroll, onContentSizeChange } = props;
    const attach = useCallback(
      (node: ScrollView | null) => {
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
        hooks.current.attach(node);
      },
      [ref],
    );
    const scrolled = useCallback(
      (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        // Photos fetched in the background wait while the grid moves.
        noteGridBusy();
        onScroll?.(event);
      },
      [onScroll],
    );
    const sized = useCallback(
      (width: number, height: number) => {
        onContentSizeChange?.(width, height);
        hooks.current.contentHeight(height);
      },
      [onContentSizeChange],
    );
    return <ScrollView {...props} ref={attach} onScroll={scrolled} onContentSizeChange={sized} />;
  });
}

/**
 * The photo grid: rows of square tiles under day headers.
 *
 * Virtualised by row, not by day. A day used to be one list item holding all
 * of its photos, so a busy day mounted hundreds of images at once and the list
 * rendered whole days in bursts whenever scrolling paused. Rows have known
 * heights, so positions are computed rather than measured, which is also what
 * lets the scrollbar jump to any date exactly.
 *
 * Drawn by FlashList, which recycles rows: a row scrolled off the top is
 * handed the photos coming in at the bottom rather than being thrown away and
 * built again, so a fast fling creates next to nothing and the JavaScript
 * thread keeps up with the fingers.
 */
export function PhotoGrid({
  assets,
  loading,
  refreshing,
  onRefresh,
  onEndReached,
  loadingMore,
  empty,
  header,
  groupByDate = true,
  bottomSpace = 0,
  topSpace = 0,
  scroll,
  selectable = true,
  album,
  secure,
  preferPhoneFiles = false,
  expectedDays = null,
  stacks = null,
  viewerAlbum = null,
  onPick,
  pickLabel,
}: PhotoGridProps) {
  const { palette } = useSession();
  const router = useRouter();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();
  const insets = useSafeAreaInsets();
  const tabBarBottom = useTabBarBottom();

  const columns = useGridColumns();
  const { width, height: windowHeight } = useWindowDimensions();
  const tileSize = tileSizeFor(width, columns, GAP);
  const rowHeight = tileSize + GAP;
  // Two big tiles per row would stretch a 320px thumbnail; use the preview.
  const derivative = wantsPreview(tileSize, PixelRatio.get()) ? 'preview' : 'thumbnail';

  // Deletes and favourites from the viewer or a selection show at once,
  // before the screen next reloads its list.
  const [changes, setChanges] = useState(() => ({
    removed: new Set<string>(),
    leftPhone: new Set<string>(),
    favourite: new Map<string, boolean>(),
    replace: new Map<string, Asset>(),
  }));
  useEffect(
    () =>
      onGalleryChange((change) =>
        setChanges((current) => {
          const next = {
            removed: new Set(current.removed),
            leftPhone: new Set(current.leftPhone),
            favourite: new Map(current.favourite),
            replace: new Map(current.replace),
          };
          change.removed?.forEach((id) => next.removed.add(id));
          change.returned?.forEach((id) => next.removed.delete(id));
          change.leftPhone?.forEach((id) => next.leftPhone.add(id));
          change.favourite?.ids.forEach((id) => next.favourite.set(id, change.favourite!.value));
          Object.entries(change.replace ?? {}).forEach(([id, asset]) => next.replace.set(id, asset));
          return next;
        }),
      ),
    [],
  );
  const shown = useMemo(() => {
    if (
      changes.removed.size === 0 &&
      changes.leftPhone.size === 0 &&
      changes.favourite.size === 0 &&
      changes.replace.size === 0
    ) {
      return assets;
    }
    return assets
      .map((asset) => changes.replace.get(asset.id) ?? asset)
      .filter((asset) => !changes.removed.has(asset.id))
      .map((asset) => {
        const favourite = changes.favourite.get(asset.id);
        const leftPhone = asset.local && changes.leftPhone.has(asset.id);
        if (favourite === undefined && !leftPhone) return asset;
        const next = { ...asset, isFavorite: favourite ?? asset.isFavorite };
        if (leftPhone) delete next.local;
        return next;
      });
  }, [assets, changes]);

  // Each stack of lookalikes down to its top photo; the grid lays out what is left.
  const stacked = useMemo(() => applyStacks(shown, stacks), [shown, stacks]);
  const visible = stacked.shown;
  const stackedRef = useRef(stacked);
  stackedRef.current = stacked;

  const rows = useMemo(() => buildRows(visible, columns, groupByDate), [visible, columns, groupByDate]);
  const layout = useMemo(() => rowOffsets(rows, HEADER_HEIGHT, rowHeight), [rows, rowHeight]);

  const listRef = useRef<FlashList<GridRow<Asset>>>(null);
  // An animated ref on the scroll view under it: the scrubber scrolls it from
  // the UI thread, and its position is read there too.
  const scrollRef = useAnimatedRef<ScrollView>();
  const [listHeaderHeight, setListHeaderHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  // The scroll view while it is mounted: not while the grid shows its spinner.
  const [scrollNode, setScrollNode] = useState<ScrollView | null>(null);
  const scrollHooks = useRef<ScrollHooks>({ attach: () => {}, contentHeight: () => {} });
  scrollHooks.current = {
    attach: (node) => {
      if (node) scrollRef(node);
      setScrollNode(node);
    },
    contentHeight: setContentHeight,
  };
  const [GridScroller] = useState(() => makeGridScroller(scrollHooks));

  // A row of another height where FlashList had already measured one leaves it
  // placing rows from stale sizes, which would put the scrollbar's dates and
  // the viewer's tiles off: it starts its layout afresh. Rows only added at
  // the end leave what is above them alone.
  const laidOut = useRef(layout);
  if (laidOut.current !== layout) {
    const before = laidOut.current.offsets;
    laidOut.current = layout;
    const both = Math.min(before.length, layout.offsets.length);
    for (let i = 0; i < both; i++) {
      if (before[i] === layout.offsets[i]) continue;
      listRef.current?.clearLayoutCacheOnUpdate();
      break;
    }
  }

  useEffect(() => {
    if (!header) setListHeaderHeight(0);
  }, [header]);

  // Scroll position goes to the scrollbar as a shared value, written on the
  // UI thread as the list moves. Through React it arrived late whenever the
  // JavaScript thread was busy laying out rows, which is exactly while
  // scrolling, so the scrollbar trailed the photos. Code here reads it back
  // with `scrollY.value`, which is always current.
  const scrollY = useSharedValue(0);
  // Attached to the scroll view only once it exists. Reanimated's own
  // useScrollViewOffset asks its ref for the view on first render, and while
  // a grid is still loading there is no view yet: it threw, and the app
  // closed as it opened.
  const movesDock = bottomSpace > 0;
  const scrollEvents = useEvent<{ contentOffset: { y: number } }>(
    (event) => {
      'worklet';
      if (movesDock) dockFollows(event.contentOffset.y, scrollY.value);
      scrollY.value = event.contentOffset.y;
      if (scroll) scroll.value = event.contentOffset.y;
    },
    SCROLL_EVENTS,
  ) as unknown as {
    workletEventHandler: { registerForEvents: (tag: number) => void; unregisterFromEvents: (tag: number) => void };
  };
  useEffect(() => {
    const tag = scrollNode ? findNodeHandle(scrollNode) : null;
    if (!tag) return;
    const handler = scrollEvents.workletEventHandler;
    handler.registerForEvents(tag);
    return () => handler.unregisterFromEvents(tag);
  }, [scrollNode, scrollEvents]);

  const assetsRef = useRef(shown);
  assetsRef.current = shown;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const viewerAlbumRef = useRef(viewerAlbum);
  viewerAlbumRef.current = viewerAlbum;
  const fromPhoneFor = useCallback(
    (asset: Asset) => !!asset.local && (preferPhoneFiles || isLocalOnly(asset) || !auth),
    [preferPhoneFiles, auth],
  );

  // Where a tile is on screen, for the photo to grow out of or shrink into.
  // Worked out from the layout rather than measured, so it is right for a row
  // that is not drawn; a tile out of view is scrolled into it first.
  const gridView = useRef<View>(null);
  const placement = useRef({ rows, offsets: layout.offsets, tileSize, listHeaderHeight: 0, viewport: 0, maxScroll: 0 });
  placement.current = {
    rows,
    offsets: layout.offsets,
    tileSize,
    listHeaderHeight,
    // The part not under the floating tab bar.
    viewport: Math.max(tileSize, viewportHeight - bottomSpace),
    maxScroll: Math.max(0, contentHeight - viewportHeight),
  };
  /** Where the grid's top-left corner is on screen, as last measured. */
  const gridOrigin = useRef<{ x: number; y: number } | null>(null);
  const measureOrigin = useCallback(
    () =>
      new Promise<{ x: number; y: number } | null>((resolve) => {
        if (!gridView.current) resolve(null);
        else
          gridView.current.measureInWindow((x, y) => {
            gridOrigin.current = { x, y };
            resolve(gridOrigin.current);
          });
      }),
    [],
  );

  const locate = useCallback(async (asked: string): Promise<Rect | null> => {
    // A photo behind a stack goes back to where the stack is.
    const id = stackedRef.current.coverOf.get(asked) ?? asked;
    const now = placement.current;
    const rowIndex = now.rows.findIndex((row) => row.kind === 'photos' && row.assets.some((asset) => asset.id === id));
    const row = now.rows[rowIndex];
    if (!row || row.kind !== 'photos') return null;
    const column = row.assets.findIndex((asset) => asset.id === id);
    const top = now.listHeaderHeight + (now.offsets[rowIndex] ?? 0);

    let scroll = scrollY.value;
    if (top < scroll || top + now.tileSize > scroll + now.viewport) {
      scroll = Math.min(now.maxScroll, Math.max(0, top - now.viewport / 3));
      listRef.current?.scrollToOffset({ offset: scroll, animated: false });
      scrollY.value = scroll;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    // Where the grid is on screen does not change while it is open, so the
    // last measurement serves when nothing scrolled: no waiting on a fresh one.
    // The viewer is a see-through modal, so the grid stays laid out behind it
    // and can still be measured when there is none yet.
    const cached = gridOrigin.current;
    const origin = cached ?? (await measureOrigin());
    // Measured again behind the scenes, for next time.
    if (cached) void measureOrigin();
    if (!origin) return null;
    // In window coordinates: the viewer converts them into its own.
    return {
      x: origin.x + column * (now.tileSize + GAP),
      y: origin.y + top - scroll,
      width: now.tileSize,
      height: now.tileSize,
    };
  }, [listRef, measureOrigin, scrollY]);
  useEffect(() => () => clearTileLocator(locate), [locate]);

  // The photo at a point on screen, opened: for a tap the viewer took while
  // closing over this grid (see setTileOpener).
  const openAssetRef = useRef<(id: string) => void>(() => {});
  const openAt = useCallback(
    (windowX: number, windowY: number): boolean => {
      const origin = gridOrigin.current;
      if (!origin || selectedRef.current.size > 0) return false;
      const now = placement.current;
      const x = windowX - origin.x;
      const y = windowY - origin.y;
      if (x < 0 || y < 0 || y > now.viewport) return false;
      const contentY = y + scrollY.value - now.listHeaderHeight;
      if (contentY < 0) return false;
      const row = now.rows[rowAt(now.offsets, contentY)];
      if (!row || row.kind !== 'photos') return false;
      const asset = row.assets[Math.floor(x / (now.tileSize + GAP))];
      if (!asset) return false;
      openAssetRef.current(asset.id);
      return true;
    },
    [scrollY],
  );
  useEffect(() => () => clearTileOpener(openAt), [openAt]);

  // Full-size versions being fetched ahead of a tap, by asset id (see warmTile).
  const warming = useRef(new Map<string, Promise<unknown>>());
  const warmTileRef = useRef<(id: string) => void>(() => {});

  const openAsset = useCallback(
    async (id: string) => {
      // Each stack opens up in the viewer: its top photo, then the ones behind it.
      const { behind } = stackedRef.current;
      setViewerAssets(expandStacks(visibleRef.current, behind));
      const stackMembers = new Map<string, string[]>();
      for (const [cover, hidden] of behind) {
        const members = [cover, ...hidden.map((asset) => asset.id)];
        for (const member of members) stackMembers.set(member, members);
      }
      setViewerStacks(stackMembers);
      setViewerAlbum(viewerAlbumRef.current);
      setTileLocator(locate);
      setTileOpener(openAt);
      const asset = assetsRef.current.find((item) => item.id === id);
      const tileRect = asset ? await locate(id) : null;
      if (asset && tileRect) {
        // No waiting for the full-size version: it has been on its way since
        // the finger came down, and takes over from the thumbnail while the
        // photo grows. Waiting for it first was felt as a slow tap.
        warmTileRef.current(id);

        // The viewer grows the photo out of its tile itself (FlyingPhoto),
        // from the tile's thumbnail, already in memory, into the full-size
        // version the viewer then shows.
        const fromPhone = fromPhoneFor(asset);
        const thumbnail = fromPhone
          ? { uri: asset.local!.uri }
          : mediaSource(auth, `/assets/${asset.id}/${derivative}`, asset.updatedAt);
        const full = fromPhone ? thumbnail : mediaSource(auth, `/assets/${asset.id}/preview`, asset.updatedAt);
        if (full) setOpening({ id, tile: tileRect, source: full, placeholder: thumbnail });
      }
      router.push(`/photo/${id}`);
    },
    [router, locate, openAt, fromPhoneFor, auth, derivative],
  );
  openAssetRef.current = (id) => void openAsset(id);

  // --- selecting --------------------------------------------------------------
  // Long-press a photo to start, then drag across others; tap to add or
  // remove one. See src/lib/gridSelection.ts.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const picking = !!onPick;
  const selecting = selected.size > 0 || picking;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const pickingRef = useRef(picking);
  pickingRef.current = picking;

  // A tap opens the full-size version; start fetching it as the finger lands,
  // a tenth of a second or so before the tap is even recognised.
  const warmTile = useCallback(
    (id: string) => {
      if (selectedRef.current.size > 0 || warming.current.has(id)) return;
      const asset = assetsRef.current.find((item) => item.id === id);
      if (!asset || asset.type !== 'image' || fromPhoneFor(asset)) return;
      const full = mediaSource(auth, `/assets/${asset.id}/preview`, asset.updatedAt);
      if (!full?.uri) return;
      const done = Image.prefetch(full.uri, { headers: full.headers, cachePolicy: imageCache() }).catch(() => false);
      warming.current.set(id, done);
      // Kept only while it can still matter; a later tap fetches again from the disk cache.
      void done.finally(() => setTimeout(() => warming.current.delete(id), 30_000));
    },
    [auth, fromPhoneFor],
  );
  warmTileRef.current = warmTile;
  const clearSelection = useCallback(() => setSelected(new Set()), []);

  // A long press ends with the finger lifting, which the tile would otherwise
  // take as a tap and undo the selection it just made.
  const ignoreTapUntil = useRef(0);
  const pressTile = useCallback(
    (id: string) => {
      if (Date.now() < ignoreTapUntil.current) return;
      if (selectedRef.current.size === 0 && !pickingRef.current) {
        openAsset(id);
        return;
      }
      haptic('tick');
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [openAsset],
  );

  // Photos deleted elsewhere drop out of the selection too.
  useEffect(() => {
    if (selectedRef.current.size === 0) return;
    const present = new Set(shown.map((asset) => asset.id));
    setSelected((current) => {
      const next = new Set([...current].filter((id) => present.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [shown]);

  // Back leaves selecting before it leaves the screen (picking, it leaves).
  useEffect(() => {
    if (!selecting || picking) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      clearSelection();
      return true;
    });
    return () => subscription.remove();
  }, [selecting, picking, clearSelection]);

  // The tab bar slides away while selecting; the selection bar takes its place.
  const gridId = useId();
  useEffect(() => {
    setGridSelecting(gridId, selecting);
  }, [gridId, selecting]);
  useEffect(() => () => setGridSelecting(gridId, false), [gridId]);

  const selectedAssets = useMemo(
    () => (selecting ? shown.filter((asset) => selected.has(asset.id)) : []),
    [selecting, shown, selected],
  );

  // --- pinch to resize ------------------------------------------------------
  // The grid re-flows while the fingers move, the way a gallery app's does.
  // Between steps it follows the fingers by scaling about them on the UI
  // thread. Once they ask for tiles far enough from the current size, it
  // steps to one photo fewer or more per row, as many times as the pinch goes
  // on. Each new layout takes over at the size the old one was showing, with
  // the photo under the fingers kept where it was, so nothing snaps.
  //
  // Sizes are measured against the tile when the pinch began: the fingers ask
  // for `startTile × scale`, `pinchBase` is the current tile over `startTile`,
  // so the grid shows `scale / pinchBase` on top of its own layout.
  const pinchScale = useSharedValue(1);
  const pinchBase = useSharedValue(1);
  const gestureScale = useSharedValue(1);
  const pinching = useSharedValue(false);
  /** Set while a step's layout is on its way, so steps land one at a time. */
  const stepping = useSharedValue(false);
  const columnsNow = useSharedValue(columns);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const viewWidth = useSharedValue(width);
  const viewHeight = useSharedValue(0);
  useEffect(() => {
    viewWidth.value = width;
  }, [width, viewWidth]);

  // The gesture is built once: a new one mid-pinch would end the pinch at the
  // first step. What it needs from the latest render, it reads from here.
  const latest = useRef({ rows, layout, listHeaderHeight, tileSize });
  latest.current = { rows, layout, listHeaderHeight, tileSize };
  const startTile = useRef(tileSize);

  const pending = useRef<{
    /** The first photo of the row under the fingers, if there was one. */
    assetId: string | null;
    /** Where in its row, 0..1, the fingers were. */
    fraction: number;
    focal: number;
    /** On-screen tile size when the step was asked for. */
    shownTile: number;
  } | null>(null);

  const beginPinch = useCallback(() => {
    startTile.current = latest.current.tileSize;
  }, []);

  const stepColumns = useCallback((next: number, focal: number, shown: number) => {
    haptic('tick');
    const now = latest.current;
    // The row under the fingers, in the layout being left.
    const contentY = scrollY.value + focal - now.listHeaderHeight;
    let index = Math.max(0, rowAt(now.layout.offsets, contentY));
    while (now.rows[index] && now.rows[index]!.kind !== 'photos') index++;
    const row = now.rows[index];
    const top = now.layout.offsets[index] ?? 0;
    pending.current = {
      assetId: row && row.kind === 'photos' ? (row.assets[0]?.id ?? null) : null,
      fraction: Math.min(1, Math.max(0, (contentY - top) / now.tileSize)),
      focal,
      shownTile: now.tileSize * shown,
    };
    setGridColumns(next);
  }, [scrollY]);

  // Once a new column count has laid out: put the photo back under the
  // fingers and carry on from the size the old layout was showing.
  useLayoutEffect(() => {
    columnsNow.value = columns;
    const anchor = pending.current;
    pending.current = null;
    // A change from Settings rather than a pinch: nothing to carry over.
    if (!anchor) return;

    const index = anchor.assetId
      ? rows.findIndex((row) => row.kind === 'photos' && row.assets.some((asset) => asset.id === anchor.assetId))
      : -1;
    if (index >= 0) {
      const top = listHeaderHeight + (layout.offsets[index] ?? 0);
      const offset = Math.max(0, top + anchor.fraction * tileSize - anchor.focal);
      listRef.current?.scrollToOffset({ offset, animated: false });
    }

    if (pinching.value) {
      // Fingers still down: they carry on against the new tile size.
      pinchBase.value = tileSize / startTile.current;
      pinchScale.value = Math.min(PINCH_MAX, Math.max(PINCH_MIN, gestureScale.value / pinchBase.value));
    } else {
      // They let go before the layout landed: settle from the size shown.
      pinchScale.value = withSequence(
        withTiming(anchor.shownTile / tileSize, { duration: 0 }),
        withTiming(1, { duration: 220 }),
      );
    }
    stepping.value = false;
    // Only a column change should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns]);

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((event) => {
          focalX.value = event.focalX;
          focalY.value = event.focalY;
          pinchBase.value = 1;
          stepping.value = false;
          pinching.value = true;
          runOnJS(beginPinch)();
        })
        .onUpdate((event) => {
          gestureScale.value = event.scale;
          const relative = event.scale / pinchBase.value;
          if (!stepping.value) {
            const next = pinchStep(columnsNow.value, relative);
            if (next !== columnsNow.value) {
              stepping.value = true;
              runOnJS(stepColumns)(next, focalY.value, relative);
            }
          }
          // At the smallest or largest size the grid only gives a little, so
          // it reads as the end of the range rather than a zoom.
          pinchScale.value =
            !stepping.value && atPinchLimit(columnsNow.value, relative)
              ? 1 + (relative - 1) * 0.15
              : Math.min(PINCH_MAX, Math.max(PINCH_MIN, relative));
        })
        .onFinalize(() => {
          pinching.value = false;
          pinchScale.value = withTiming(1, { duration: 200 });
        }),
    [
      beginPinch,
      stepColumns,
      columnsNow,
      focalX,
      focalY,
      gestureScale,
      pinchBase,
      pinchScale,
      pinching,
      stepping,
    ],
  );

  // --- drag to select ----------------------------------------------------------
  // Runs on the JS thread: each step changes the selection, which is React
  // state anyway. Handlers are read through a ref so the gesture is built once
  // and a re-render mid-drag does not cancel it.
  const order = useMemo(() => visible.map((asset) => asset.id), [visible]);
  const positionOf = useMemo(() => new Map(order.map((id, index) => [id, index])), [order]);
  const dragInfo = useRef({ rows, offsets: layout.offsets, tileSize, listHeaderHeight, order, positionOf });
  dragInfo.current = { rows, offsets: layout.offsets, tileSize, listHeaderHeight, order, positionOf };
  const edgeInfo = useRef({ top: 0, bottom: 0, maxScroll: 0 });
  edgeInfo.current = {
    top: topSpace + EDGE_ZONE,
    bottom: viewportHeight - Math.max(bottomSpace, SELECTION_BAR_SPACE) - EDGE_ZONE,
    maxScroll: Math.max(0, contentHeight - viewportHeight),
  };

  const dragState = useRef<{
    anchor: number;
    mode: DragMode;
    before: Set<string>;
    x: number;
    y: number;
    /** The photo the finger was last over, so each new one gets one tick. */
    last: number;
    frame: number | null;
  } | null>(null);

  const positionAt = (x: number, y: number): number => {
    const info = dragInfo.current;
    const contentY = y + scrollY.value - info.listHeaderHeight;
    const asset = assetAtPoint(info.rows, info.offsets, x, contentY, info.tileSize, GAP);
    return asset ? (info.positionOf.get(asset.id) ?? -1) : -1;
  };
  const applyDrag = () => {
    const state = dragState.current;
    if (!state) return;
    const at = positionAt(state.x, state.y);
    if (at < 0 || at === state.last) return;
    state.last = at;
    haptic('tick');
    setSelected(dragSelection(state.before, dragInfo.current.order, state.anchor, at, state.mode));
  };

  const dragHandlers = useRef({
    begin: (_x: number, _y: number) => {},
    move: (_x: number, _y: number) => {},
    end: () => {},
  });
  dragHandlers.current = {
    begin: (x, y) => {
      const at = positionAt(x, y);
      if (at < 0) return;
      const before = selectedRef.current;
      const mode: DragMode = before.has(dragInfo.current.order[at]!) ? 'deselect' : 'select';
      ignoreTapUntil.current = Number.MAX_SAFE_INTEGER;
      haptic('longPress');
      const state = { anchor: at, mode, before, x, y, last: at, frame: null as number | null };
      dragState.current = state;
      setSelected(dragSelection(before, dragInfo.current.order, at, at, mode));

      // Held near the top or bottom, the grid scrolls on under the finger.
      const tick = () => {
        if (dragState.current !== state) return;
        const edge = edgeInfo.current;
        const step = state.y < edge.top ? -EDGE_SPEED : state.y > edge.bottom ? EDGE_SPEED : 0;
        const offset = Math.min(edge.maxScroll, Math.max(0, scrollY.value + step));
        if (step !== 0 && offset !== scrollY.value) {
          scrollY.value = offset;
          listRef.current?.scrollToOffset({ offset, animated: false });
          applyDrag();
        }
        state.frame = requestAnimationFrame(tick);
      };
      state.frame = requestAnimationFrame(tick);
    },
    move: (x, y) => {
      const state = dragState.current;
      if (!state) return;
      state.x = x;
      state.y = y;
      applyDrag();
    },
    end: () => {
      const state = dragState.current;
      // Also called when a plain tap or a scroll ends the gesture before it began.
      if (!state) return;
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      dragState.current = null;
      ignoreTapUntil.current = Date.now() + 250;
    },
  };

  const dragSelect = useMemo(
    () =>
      Gesture.Pan()
        .enabled(selectable)
        .activateAfterLongPress(300)
        .maxPointers(1)
        .runOnJS(true)
        .onStart((event) => dragHandlers.current.begin(event.x, event.y))
        .onUpdate((event) => dragHandlers.current.move(event.x, event.y))
        .onFinalize(() => dragHandlers.current.end()),
    [selectable],
  );
  const gestures = useMemo(() => Gesture.Simultaneous(pinch, dragSelect), [pinch, dragSelect]);

  /** A day header, while selecting, selects or clears that whole day. */
  const toggleDay = useCallback(
    (headerIndex: number) => {
      const ids: string[] = [];
      for (let i = headerIndex + 1; i < rows.length; i++) {
        const row = rows[i]!;
        if (row.kind !== 'photos') break;
        for (const asset of row.assets) ids.push(asset.id);
      }
      haptic('tick');
      setSelected((current) => {
        const next = new Set(current);
        if (ids.every((id) => current.has(id))) ids.forEach((id) => next.delete(id));
        else ids.forEach((id) => next.add(id));
        return next;
      });
    },
    [rows],
  );

  const pinchStyle = useAnimatedStyle(() => {
    const dx = focalX.value - viewWidth.value / 2;
    const dy = focalY.value - viewHeight.value / 2;
    return {
      transform: [
        { translateX: dx },
        { translateY: dy },
        { scale: pinchScale.value },
        { translateX: -dx },
        { translateY: -dy },
      ],
    };
  });

  // Every row's size is known, so FlashList places rows exactly where the
  // layout here says they are, before it has drawn them.
  const overrideItemLayout = useCallback(
    (itemLayout: { span?: number; size?: number }, item: GridRow<Asset>) => {
      itemLayout.size = item.kind === 'header' ? HEADER_HEIGHT : rowHeight;
    },
    [rowHeight],
  );

  const renderItem = useCallback(
    ({ item, index: rowIndex }: { item: GridRow<Asset>; index: number }) => {
      if (item.kind === 'header') {
        if (selecting) {
          return (
            <Pressable style={[styles.header, styles.headerSelecting]} onPress={() => toggleDay(rowIndex)}>
              <Text style={[styles.headerText, styles.headerLabel]} numberOfLines={1}>
                {item.label}
              </Text>
              <Ionicons name="checkmark-circle-outline" size={20} color={palette.textSecondary} />
            </Pressable>
          );
        }
        return (
          <View style={styles.header}>
            <Text style={styles.headerText} numberOfLines={1}>
              {item.label}
              {item.place ? <Text style={styles.headerPlace}>{`  ${item.place}`}</Text> : null}
            </Text>
          </View>
        );
      }
      return (
        <View style={[styles.row, { height: rowHeight }]}>
          {item.assets.map((asset, index) => (
            <Tile
              // By place in the row, not by photo: a recycled row keeps its
              // tiles and hands them new photos rather than building new ones.
              key={index}
              asset={asset}
              size={tileSize}
              last={index === columns - 1}
              auth={auth}
              derivative={derivative}
              selecting={selecting}
              selected={selecting && selected.has(asset.id)}
              fromPhone={fromPhoneFor(asset)}
              stackCount={stacked.countOf.get(asset.id)}
              onPress={pressTile}
              onPressIn={warmTile}
              styles={styles}
            />
          ))}
        </View>
      );
    },
    [styles, rowHeight, tileSize, columns, auth, derivative, pressTile, warmTile, selecting, selected, toggleDay, palette, fromPhoneFor, stacked],
  );

  /**
   * Scrubbing: fetch the thumbnails where the scrollbar is.
   *
   * Dragging the scrollbar jumps the grid faster than tiles can load, and a
   * tile's download is cancelled when its row scrolls away again, so nothing
   * ever arrived. A prefetch is not cancelled: it lands in the cache and the
   * tile draws from there. Only where the finger is moving slowly enough to
   * be looking, and always where it lets go, so a fling across years does not
   * queue thousands of downloads ahead of the ones that matter.
   */
  const scrubFetched = useRef(new Set<string>());
  const lastScrub = useRef({ offset: 0, at: 0 });
  const onScrub = useCallback(
    (offset: number, settled: boolean) => {
      const now = Date.now();
      const moved = Math.abs(offset - lastScrub.current.offset);
      const elapsed = Math.max(1, now - lastScrub.current.at);
      lastScrub.current = { offset, at: now };
      const screen = Math.max(tileSize, viewportHeight);
      // More than two screens per tenth of a second is skimming, not looking.
      if (!settled && (moved / elapsed) * 100 > screen * 2) return;

      const first = Math.max(0, rowAt(layout.offsets, offset - listHeaderHeight));
      const last = rowAt(layout.offsets, offset - listHeaderHeight + screen * 1.5);
      const urls: string[] = [];
      let headers: Record<string, string> | undefined;
      for (let i = first; i <= Math.max(first, last) && i < rows.length; i++) {
        const row = rows[i]!;
        if (row.kind !== 'photos') continue;
        for (const asset of row.assets) {
          if (fromPhoneFor(asset) || scrubFetched.current.has(asset.id)) continue;
          const source = mediaSource(auth, `/assets/${asset.id}/${derivative}`, asset.updatedAt);
          if (!source?.uri) continue;
          scrubFetched.current.add(asset.id);
          urls.push(source.uri);
          headers = source.headers;
        }
      }
      if (scrubFetched.current.size > 5000) scrubFetched.current.clear();
      if (urls.length > 0) void Image.prefetch(urls, { headers, cachePolicy: imageCache() }).catch(() => {});
    },
    [rows, layout, listHeaderHeight, tileSize, viewportHeight, fromPhoneFor, auth, derivative],
  );

  // The scrollbar's position, set through the list itself: React Native's own
  // scroll stops a fling still coasting, which would otherwise carry on under
  // the scrollbar and pull the grid back once it was let go (GridScrubber).
  const commitScroll = useCallback(
    (offset: number) => listRef.current?.scrollToOffset({ offset, animated: false }),
    [listRef],
  );

  // What the server says is still to load.
  const toCome = useMemo(
    () => (expectedDays && groupByDate ? daysToCome(expectedDays, visible) : null),
    [expectedDays, groupByDate, visible],
  );
  const stillToCome = toCome ? expectedHeight(toCome, columns, HEADER_HEIGHT, rowHeight) : 0;

  const labelAt = useCallback(
    (offset: number): ScrubLabel => {
      const inRows = offset - listHeaderHeight;
      // Past what has loaded: name the day the server says will be there.
      if (toCome && inRows >= layout.total) {
        const day = expectedDayAt(toCome, columns, HEADER_HEIGHT, rowHeight, inRows - layout.total);
        if (day) {
          const noon = `${day}T12:00:00Z`;
          return { day: dayLabel(noon, null), place: '', month: monthLabel(noon, null) };
        }
      }
      const at = Math.max(0, rowAt(layout.offsets, inRows));
      const row = rows[at];
      if (!row || !row.label) return NO_LABEL;
      const photos = row.kind === 'photos' ? row : rows[at + 1];
      const first = photos?.kind === 'photos' ? photos.assets[0] : undefined;
      return { day: row.label, place: row.place, month: first ? monthLabel(first.takenAt, first.takenAtOffset) : '' };
    },
    [rows, layout, listHeaderHeight, toCome, columns, rowHeight],
  );

  const listHeader = useMemo(
    () =>
      header ? (
        <View onLayout={(event) => setListHeaderHeight(event.nativeEvent.layout.height)}>{header}</View>
      ) : null,
    [header],
  );
  const refreshControl = useMemo(
    () =>
      onRefresh ? (
        <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} tintColor={palette.accentText} progressViewOffset={topSpace} />
      ) : undefined,
    [onRefresh, refreshing, palette.accentText, topSpace],
  );
  // Below what has loaded, room for what the server says is still coming.
  const footer = useMemo(
    () =>
      loadingMore || stillToCome > 0 ? (
        <View style={{ minHeight: stillToCome }}>
          {loadingMore && (
            <View style={styles.footer}>
              <ActivityIndicator color={palette.textTertiary} />
            </View>
          )}
        </View>
      ) : null,
    [loadingMore, stillToCome, styles, palette.textTertiary],
  );
  const emptyView = useMemo(() => (empty ? <>{empty}</> : null), [empty]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  const maxOffset = Math.max(0, contentHeight - viewportHeight);
  const showScrubber = rows.length > 0 && viewportHeight > 0 && contentHeight > viewportHeight * SCRUBBER_MIN_SCREENS;

  return (
    <View style={styles.fill} ref={gridView} collapsable={false} onLayout={() => void measureOrigin()}>
      <GestureDetector gesture={gestures}>
        <Reanimated.View
          style={[styles.fill, pinchStyle]}
          collapsable={false}
          onLayout={(event) => {
            viewHeight.value = event.nativeEvent.layout.height;
          }}
        >
          <FlashList
            ref={listRef}
            data={rows}
            keyExtractor={rowKey}
            renderItem={renderItem}
            // Rows re-render when anything they draw from changes, not only their data.
            extraData={renderItem}
            getItemType={rowType}
            estimatedItemSize={tileSize}
            overrideItemLayout={overrideItemLayout}
            estimatedListSize={{ width, height: windowHeight }}
            drawDistance={DRAW_DISTANCE}
            renderScrollComponent={GridScroller}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={emptyView}
            ListFooterComponent={footer}
            refreshControl={refreshControl}
            onEndReached={onEndReached}
            onEndReachedThreshold={1.5}
            scrollEventThrottle={16}
            onLayout={(event: LayoutChangeEvent) => setViewportHeight(event.nativeEvent.layout.height)}
            contentContainerStyle={
              bottomSpace || selecting
                ? { paddingBottom: bottomSpace + (selecting && bottomSpace === 0 ? SELECTION_BAR_SPACE : 0) }
                : undefined
            }
            showsVerticalScrollIndicator={!showScrubber}
          />
        </Reanimated.View>
      </GestureDetector>

      {showScrubber && (
        <GridScrubber
          bottomInset={bottomSpace}
          topInset={topSpace}
          // Not over the header, nor under what an album lays over it.
          hiddenAbove={Math.max(HIDDEN_ABOVE, listHeaderHeight - topSpace)}
          scrollY={scrollY}
          maxOffset={maxOffset}
          labelAt={labelAt}
          listRef={scrollRef}
          onScrub={onScrub}
          commitScroll={commitScroll}
        />
      )}

      {picking && (
        <View style={[styles.pickBar, { bottom: insets.bottom + spacing.md }]} pointerEvents="box-none">
          <Pressable
            style={[styles.pickButton, selected.size === 0 && styles.pickButtonOff]}
            disabled={selected.size === 0}
            onPress={() => onPick?.(shown.filter((asset) => selected.has(asset.id)))}
            accessibilityRole="button"
          >
            <Text style={styles.pickText}>
              {selected.size === 0 ? 'Tap photos to choose them' : (pickLabel?.(selected.size) ?? `Choose ${selected.size}`)}
            </Text>
          </Pressable>
        </View>
      )}

      {selecting && !picking && (
        <SelectionBar
          album={album}
          secure={secure}
          selected={selectedAssets}
          bottom={bottomSpace > 0 ? tabBarBottom : insets.bottom + spacing.md}
          onClose={clearSelection}
        />
      )}
    </View>
  );
}

const rowKey = (row: GridRow<Asset>) => row.key;
/** Everything that moves the scroll view: dragging, flinging, and scrolling it from code. */
const SCROLL_EVENTS = ['onScroll', 'onScrollBeginDrag', 'onScrollEndDrag', 'onMomentumScrollBegin', 'onMomentumScrollEnd'];
/** Headers and rows of photos are recycled separately, each into its own kind. */
// A day's short last row is its own type: recycled into a full row (or the
// other way round) it would mount or unmount tiles mid-scroll, which is a
// frame drop each time in a library of many small days.
const rowType = (row: GridRow<Asset>) => (row.kind === 'header' ? 'header' : `photos${row.assets.length}`);

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.xxl,
    },
    fill: { flex: 1 },
    header: {
      height: HEADER_HEIGHT,
      justifyContent: 'flex-end',
      paddingHorizontal: spacing.md,
      paddingBottom: 10,
    },
    headerSelecting: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
    headerLabel: { flex: 1 },
    headerText: {
      fontSize: fontSize.md + 1,
      fontWeight: '600',
      letterSpacing: -0.2,
      color: p.textPrimary,
    },
    headerPlace: { fontSize: fontSize.sm, fontWeight: '400', letterSpacing: 0, color: p.textSecondary },
    row: { flexDirection: 'row' },
    tile: { width: '100%', height: '100%', backgroundColor: p.surfaceRaised },
    videoBadge: {
      position: 'absolute',
      right: 4,
      bottom: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: radius.full,
      backgroundColor: 'rgba(0,0,0,0.6)',
    },
    videoBadgeText: { fontSize: 10, color: '#fff', fontWeight: '600' },
    notBackedUp: {
      position: 'absolute',
      right: 4,
      top: 4,
      padding: 3,
      borderRadius: radius.full,
      backgroundColor: 'rgba(0,0,0,0.55)',
    },
    stackBadge: {
      position: 'absolute',
      right: 4,
      top: 4,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      paddingHorizontal: 5,
      height: 18,
      borderRadius: radius.full,
      backgroundColor: 'rgba(0,0,0,0.55)',
    },
    stackBadgeText: { fontSize: 10, color: '#fff', fontWeight: '700' },
    favouriteDot: {
      position: 'absolute',
      left: 5,
      bottom: 5,
      width: 7,
      height: 7,
      borderRadius: radius.full,
      backgroundColor: '#fff',
    },
    selectedFrame: { ...StyleSheet.absoluteFillObject, borderColor: p.surfaceBase },
    check: {
      position: 'absolute',
      left: 6,
      top: 6,
      width: 22,
      height: 22,
      borderRadius: radius.full,
      borderWidth: 2,
      borderColor: '#fff',
      backgroundColor: 'rgba(0,0,0,0.2)',
    },
    checkFill: {
      position: 'absolute',
      left: -2,
      top: -2,
      width: 22,
      height: 22,
      borderRadius: radius.full,
      backgroundColor: p.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    footer: { padding: spacing.xl, alignItems: 'center' },
    pickBar: { position: 'absolute', left: spacing.md, right: spacing.md, alignItems: 'center' },
    pickButton: {
      alignSelf: 'stretch',
      height: 50,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accent,
    },
    pickButtonOff: { backgroundColor: p.surfaceHover },
    pickText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
