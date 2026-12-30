import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Image } from 'expo-image';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { MediaAuth } from '../lib/mediaSource';
import { mediaSource } from '../lib/mediaSource';
import { springy } from '../lib/motion';
import { thumbhashSource } from '../lib/thumbhash';
import { imageCache } from '../lib/unlocks';
import type { Asset } from '../types';

export const FILMSTRIP_HEIGHT = 46;
const WIDTH = 34;
const WIDTH_CURRENT = 54;
const GAP = 4;
/** Passing quicker than this, no photo is drawn wide: each would only be laying the strip out again. */
const SLOW_MS = 90;
/** This long without moving, let go, and it has come to rest. */
const REST_MS = 140;

/** The photos either side of the one being looked at, along the bottom of the viewer; tapping one
 * goes to it, and dragging along them shows each as it passes the middle. */
export const Filmstrip = memo(function Filmstrip({
  assets,
  index,
  auth,
  width,
  onPick,
  onPass,
  onSettle,
}: {
  assets: Asset[];
  index: number;
  auth: MediaAuth | null;
  width: number;
  onPick: (id: string) => void;
  /** Dragged along, this one is in the middle now. */
  onPass: (index: number) => void;
  /** And this is the one it came to rest on. */
  onSettle: (index: number) => void;
}) {
  // The one drawn wide: the photo showing, or, dragged along slowly, the one
  // in the middle. None (-1) while they fly past.
  const [middle, setMiddle] = useState(index);
  useEffect(() => setMiddle(index), [index]);
  const scrubbing = useRef(false);
  const held = useRef(false);
  const passing = useRef(index);
  const passedAt = useRef(0);
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopWaiting = useCallback(() => {
    if (rest.current) clearTimeout(rest.current);
    rest.current = null;
  }, []);
  useEffect(() => stopWaiting, [stopWaiting]);
  const settle = useCallback(() => {
    stopWaiting();
    if (!scrubbing.current || held.current) return;
    scrubbing.current = false;
    setMiddle(passing.current);
    onSettle(passing.current);
  }, [onSettle, stopWaiting]);
  // At rest is told by the strip no longer moving, not by whether a glide was
  // announced in time: on a hard flick that came late, and the strip was taken
  // to have stopped while it was still flying.
  const waitForRest = useCallback(() => {
    stopWaiting();
    if (!held.current) rest.current = setTimeout(settle, REST_MS);
  }, [settle, stopWaiting]);
  // Only a finger's scrolling, and the glide after it: not its own, following the photos.
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!scrubbing.current) return;
      waitForRest();
      const at = Math.round(event.nativeEvent.contentOffset.x / (WIDTH + GAP));
      const next = Math.max(0, Math.min(assets.length - 1, at));
      if (next === passing.current) return;
      const now = Date.now();
      const slow = now - passedAt.current > SLOW_MS;
      passedAt.current = now;
      passing.current = next;
      setMiddle(slow ? next : -1);
      onPass(next);
    },
    [assets.length, onPass, waitForRest],
  );
  const list = useRef<FlatList<Asset>>(null);
  // With this much room at each end, scrolled to a photo's place it is in the middle.
  const side = (width - WIDTH_CURRENT) / 2;
  const first = useRef(true);
  useEffect(() => {
    // It starts out in place (`contentOffset`); after that it glides.
    if (first.current) first.current = false;
    else list.current?.scrollToOffset({ offset: index * (WIDTH + GAP), animated: true });
  }, [index]);

  const getItemLayout = useCallback(
    (_: unknown, at: number) => ({
      index: at,
      length: (at === middle ? WIDTH_CURRENT : WIDTH) + GAP,
      offset: side + at * (WIDTH + GAP) + (middle >= 0 && at > middle ? WIDTH_CURRENT - WIDTH : 0),
    }),
    [middle, side],
  );
  const renderItem = useCallback(
    ({ item, index: at }: { item: Asset; index: number }) => (
      <Frame asset={item} current={at === middle} auth={auth} onPick={onPick} />
    ),
    [middle, auth, onPick],
  );

  return (
    <FlatList
      ref={list}
      data={assets}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyExtractor={(item) => item.id}
      getItemLayout={getItemLayout}
      // Which frames are drawn first: those either side as well, not only from this one on.
      initialScrollIndex={Math.max(0, index - 6)}
      contentOffset={{ x: index * (WIDTH + GAP), y: 0 }}
      renderItem={renderItem}
      extraData={middle}
      onScroll={onScroll}
      scrollEventThrottle={16}
      snapToInterval={WIDTH + GAP}
      onScrollBeginDrag={() => {
        stopWaiting();
        if (!scrubbing.current) passing.current = index;
        held.current = true;
        scrubbing.current = true;
      }}
      onScrollEndDrag={() => {
        held.current = false;
        waitForRest();
      }}
      onMomentumScrollEnd={settle}
      windowSize={3}
      initialNumToRender={14}
      maxToRenderPerBatch={14}
      contentContainerStyle={{ paddingHorizontal: side }}
    />
  );
});

const Frame = memo(function Frame({
  asset,
  current,
  auth,
  onPick,
}: {
  asset: Asset;
  current: boolean;
  auth: MediaAuth | null;
  onPick: (id: string) => void;
}) {
  const wide = useSharedValue(current ? 1 : 0);
  useEffect(() => {
    wide.value = withTiming(current ? 1 : 0, springy);
  }, [current, wide]);
  const style = useAnimatedStyle(() => ({
    width: WIDTH + (WIDTH_CURRENT - WIDTH) * wide.value,
    opacity: 0.6 + 0.4 * Math.min(1, Math.max(0, wide.value)),
  }));
  return (
    // Not PressableScale: a strip flying past mounts dozens of these a second.
    <Pressable
      onPress={() => onPick(asset.id)}
      style={styles.slot}
      accessibilityRole="button"
      accessibilityLabel={current ? 'This photo' : 'Show this photo'}
    >
      <Reanimated.View style={[styles.frame, style]}>
        <Image
          source={asset.local ? { uri: asset.local.uri } : mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt)}
          placeholder={thumbhashSource(asset.thumbhash, !!asset.local)}
          placeholderContentFit="cover"
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy={imageCache()}
          recyclingKey={asset.id}
        />
      </Reanimated.View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  slot: { marginRight: GAP },
  frame: { height: FILMSTRIP_HEIGHT, borderRadius: 8, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.08)' },
});
