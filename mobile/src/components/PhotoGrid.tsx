import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  PixelRatio,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { columnsAfterPinch, tileSizeFor, wantsPreview } from '../lib/gridColumns';
import { buildRows, rowAt, rowOffsets, type GridRow } from '../lib/gridRows';
import { setGridColumns, useGridColumns } from '../lib/gridSize';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { mediaSource, type MediaAuth } from '../lib/mediaSource';
import { useSession } from '../lib/session';
import { setViewerAssets } from '../lib/viewer';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Asset } from '../types';
import { GridScrubber } from './GridScrubber';

const GAP = 2;
/** Day headers have a fixed height too, so every row's position is known. */
const HEADER_HEIGHT = 44;
/** The scrollbar appears once the grid is this many screens long. */
const SCRUBBER_MIN_SCREENS = 3;
/** How far a pinch can stretch the grid before letting go. */
const PINCH_MIN = 0.5;
const PINCH_MAX = 2.2;

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface PhotoGridProps {
  assets: Asset[];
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
  onOpen,
  styles,
}: {
  asset: Asset;
  size: number;
  last: boolean;
  auth: MediaAuth | null;
  derivative: 'thumbnail' | 'preview';
  onOpen: (id: string) => void;
  styles: Styles;
}) {
  return (
    <Pressable
      onPress={() => onOpen(asset.id)}
      // No gap after the last tile of a row, so a row fills the width exactly.
      style={{ width: size, height: size, marginRight: last ? 0 : GAP }}
    >
      <Image
        source={mediaSource(auth, `/assets/${asset.id}/${derivative}`, asset.updatedAt)}
        onError={retryMediaAuth}
        style={styles.tile}
        contentFit="cover"
        transition={120}
        cachePolicy="memory-disk"
        recyclingKey={asset.id}
      />

      {asset.type === 'video' && (
        <View style={styles.videoBadge}>
          <Text style={styles.videoBadgeText}>
            {asset.durationMs ? formatDuration(asset.durationMs) : 'Video'}
          </Text>
        </View>
      )}

      {asset.isFavorite && <View style={styles.favouriteDot} />}
    </Pressable>
  );
});

/**
 * The photo grid: rows of square tiles under day headers.
 *
 * Virtualised by row, not by day. A day used to be one list item holding all
 * of its photos, so a busy day mounted hundreds of images at once and the list
 * rendered whole days in bursts whenever scrolling paused. Rows have fixed
 * heights, so positions are computed rather than measured, which is also what
 * lets the scrollbar jump to any date exactly.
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
}: PhotoGridProps) {
  const { palette } = useSession();
  const router = useRouter();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();

  const columns = useGridColumns();
  const { width } = useWindowDimensions();
  const tileSize = tileSizeFor(width, columns, GAP);
  const rowHeight = tileSize + GAP;
  // Two big tiles per row would stretch a 320px thumbnail; use the preview.
  const derivative = wantsPreview(tileSize, PixelRatio.get()) ? 'preview' : 'thumbnail';

  const rows = useMemo(() => buildRows(assets, columns, groupByDate), [assets, columns, groupByDate]);
  const layout = useMemo(() => rowOffsets(rows, HEADER_HEIGHT, rowHeight), [rows, rowHeight]);

  const listRef = useRef<FlatList<GridRow<Asset>>>(null);
  const [listHeaderHeight, setListHeaderHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  useEffect(() => {
    if (!header) setListHeaderHeight(0);
  }, [header]);

  // Scroll position goes straight to the scrollbar, not into this component's
  // state: re-rendering the whole grid on every scroll frame is what makes
  // long lists stutter.
  const scrollListeners = useRef(new Set<(offset: number) => void>()).current;
  const subscribeToScroll = useCallback(
    (listener: (offset: number) => void) => {
      scrollListeners.add(listener);
      return () => {
        scrollListeners.delete(listener);
      };
    },
    [scrollListeners],
  );
  const scrollOffsetRef = useRef(0);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = event.nativeEvent.contentOffset.y;
      scrollOffsetRef.current = offset;
      scrollListeners.forEach((listener) => listener(offset));
    },
    [scrollListeners],
  );

  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const openAsset = useCallback(
    (id: string) => {
      setViewerAssets(assetsRef.current);
      router.push(`/photo/${id}`);
    },
    [router],
  );

  // --- pinch to resize ------------------------------------------------------
  // While the fingers move, the whole grid scales about them on the UI thread,
  // so it follows the pinch with no re-layout. When they lift, the column
  // count changes and the new layout starts at exactly the size the old one
  // was showing, then settles: one continuous motion rather than a snap. The
  // photo under the fingers stays where it was.
  const pinchScale = useSharedValue(1);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const viewWidth = useSharedValue(width);
  const viewHeight = useSharedValue(0);
  useEffect(() => {
    viewWidth.value = width;
  }, [width, viewWidth]);

  const pending = useRef<{
    assetId: string;
    /** Where in its row, 0..1, the fingers were. */
    fraction: number;
    focal: number;
    /** On-screen tile size when the fingers lifted. */
    shownTile: number;
  } | null>(null);

  const finishPinch = useCallback(
    (scale: number, focal: number) => {
      const next = columnsAfterPinch(columns, scale);
      if (next === columns) {
        pinchScale.value = withTiming(1, { duration: 200 });
        return;
      }

      // The row under the fingers, in the layout being left.
      const contentY = scrollOffsetRef.current + focal - listHeaderHeight;
      let index = Math.max(0, rowAt(layout.offsets, contentY));
      while (rows[index] && rows[index]!.kind !== 'photos') index++;
      const row = rows[index];
      if (row && row.kind === 'photos' && row.assets[0]) {
        const top = layout.offsets[index] ?? 0;
        pending.current = {
          assetId: row.assets[0].id,
          fraction: Math.min(1, Math.max(0, (contentY - top) / rowHeight)),
          focal,
          shownTile: tileSize * scale,
        };
      } else {
        pending.current = null;
        pinchScale.value = withTiming(1, { duration: 200 });
      }
      setGridColumns(next);
    },
    [columns, rows, layout, listHeaderHeight, rowHeight, tileSize, pinchScale],
  );

  // After the new column count has laid out: put that photo back under the
  // fingers, start from the size it was shown at, and settle to the new size.
  useLayoutEffect(() => {
    const anchor = pending.current;
    if (!anchor) return;
    pending.current = null;

    const index = rows.findIndex(
      (row) => row.kind === 'photos' && row.assets.some((asset) => asset.id === anchor.assetId),
    );
    if (index >= 0) {
      const top = listHeaderHeight + (layout.offsets[index] ?? 0);
      const offset = Math.max(0, top + anchor.fraction * rowHeight - anchor.focal);
      listRef.current?.scrollToOffset({ offset, animated: false });
    }
    pinchScale.value = withSequence(
      withTiming(anchor.shownTile / tileSize, { duration: 0 }),
      withTiming(1, { duration: 260 }),
    );
    // Only a column change should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns]);

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((event) => {
          focalX.value = event.focalX;
          focalY.value = event.focalY;
        })
        .onUpdate((event) => {
          pinchScale.value = Math.min(PINCH_MAX, Math.max(PINCH_MIN, event.scale));
        })
        .onEnd(() => {
          runOnJS(finishPinch)(pinchScale.value, focalY.value);
        }),
    [finishPinch, focalX, focalY, pinchScale],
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

  const getItemLayout = useCallback(
    (_data: ArrayLike<GridRow<Asset>> | null | undefined, index: number) => ({
      index,
      length: rows[index]?.kind === 'header' ? HEADER_HEIGHT : rowHeight,
      // Offsets count from the top of the scroll content, header included.
      offset: listHeaderHeight + (layout.offsets[index] ?? 0),
    }),
    [rows, rowHeight, layout, listHeaderHeight],
  );

  const renderItem = useCallback(
    ({ item }: { item: GridRow<Asset> }) => {
      if (item.kind === 'header') {
        return (
          <View style={styles.header}>
            <Text style={styles.headerText} numberOfLines={1}>
              {item.label}
            </Text>
          </View>
        );
      }
      return (
        <View style={[styles.row, { height: rowHeight }]}>
          {item.assets.map((asset, index) => (
            <Tile
              key={asset.id}
              asset={asset}
              size={tileSize}
              last={index === columns - 1}
              auth={auth}
              derivative={derivative}
              onOpen={openAsset}
              styles={styles}
            />
          ))}
        </View>
      );
    },
    [styles, rowHeight, tileSize, columns, auth, derivative, openAsset],
  );

  const labelAt = useCallback(
    (offset: number) => rows[Math.max(0, rowAt(layout.offsets, offset - listHeaderHeight))]?.label ?? '',
    [rows, layout, listHeaderHeight],
  );
  const scrubTo = useCallback((offset: number) => {
    listRef.current?.scrollToOffset({ offset, animated: false });
  }, []);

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
        <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} tintColor={palette.accent} />
      ) : undefined,
    [onRefresh, refreshing, palette.accent],
  );
  const footer = useMemo(
    () =>
      loadingMore ? (
        <View style={styles.footer}>
          <ActivityIndicator color={palette.textTertiary} />
        </View>
      ) : null,
    [loadingMore, styles, palette.textTertiary],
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
    <View style={styles.fill}>
      <GestureDetector gesture={pinch}>
        <Reanimated.View
          style={[styles.fill, pinchStyle]}
          collapsable={false}
          onLayout={(event) => {
            viewHeight.value = event.nativeEvent.layout.height;
          }}
        >
          <FlatList
            ref={listRef}
            data={rows}
            keyExtractor={rowKey}
            renderItem={renderItem}
            getItemLayout={getItemLayout}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={emptyView}
            ListFooterComponent={footer}
            refreshControl={refreshControl}
            onEndReached={onEndReached}
            onEndReachedThreshold={1.5}
            onScroll={onScroll}
            scrollEventThrottle={32}
            onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
            onContentSizeChange={(_w, height) => setContentHeight(height)}
            initialNumToRender={Math.ceil(900 / rowHeight) + 4}
            maxToRenderPerBatch={8}
            windowSize={9}
            // Android's default clips off-screen rows by detaching them, which
            // is known to leave images blank when they come back.
            removeClippedSubviews={false}
            contentContainerStyle={bottomSpace ? { paddingBottom: bottomSpace } : undefined}
            showsVerticalScrollIndicator={!showScrubber}
          />
        </Reanimated.View>
      </GestureDetector>

      {showScrubber && (
        <GridScrubber
          bottomInset={bottomSpace}
          subscribe={subscribeToScroll}
          maxOffset={maxOffset}
          labelAt={labelAt}
          onScrub={scrubTo}
        />
      )}
    </View>
  );
}

const rowKey = (row: GridRow<Asset>) => row.key;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceBase,
      paddingVertical: spacing.xxl,
    },
    fill: { flex: 1 },
    header: {
      height: HEADER_HEIGHT,
      justifyContent: 'flex-end',
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    headerText: {
      fontSize: fontSize.md,
      fontWeight: '600',
      color: p.textPrimary,
    },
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
    favouriteDot: {
      position: 'absolute',
      left: 5,
      bottom: 5,
      width: 7,
      height: 7,
      borderRadius: radius.full,
      backgroundColor: '#fff',
    },
    footer: { padding: spacing.xl, alignItems: 'center' },
  });
