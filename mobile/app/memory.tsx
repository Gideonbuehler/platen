import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { retryMediaAuth, useMediaAuth } from '../src/lib/mediaAuth';
import { mediaSource } from '../src/lib/mediaSource';
import { buildSlides, firstSlideOf, getStory, storyTitle } from '../src/lib/memoryStory';
import { setViewerAssets } from '../src/lib/viewer';
import { Scrim } from '../src/components/Scrim';
import { PressableScale } from '../src/components/PressableScale';
import { fontSize, radius, spacing } from '../src/lib/theme';

/** How long each photo stays up. */
const SLIDE_MS = 4500;
/** How far each photo drifts in while it is up: slow enough to feel alive, not to notice. */
const DRIFT_SCALE = 1.08;

/**
 * "On this day" as a story: each year's photos full-screen in turn, drifting
 * slowly in, with a bar per photo along the top.
 *
 * Tap the right of the screen for the next photo and the left for the one
 * before; hold anywhere to pause; swipe down to close. "See all" opens the
 * day in the ordinary viewer, to zoom, share or favourite.
 */
export default function MemoryStoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const auth = useMediaAuth();

  const [{ memories, start }] = useState(getStory);
  const slides = useMemo(() => buildSlides(memories), [memories]);
  const [at, setAt] = useState(() => firstSlideOf(slides, start));
  const slide = slides[at];
  const memory = slide ? memories[slide.memoryIndex] : undefined;

  const progress = useSharedValue(0);
  const drift = useSharedValue(1);
  const dragY = useSharedValue(0);

  const close = useCallback(() => router.back(), [router]);

  // Opened cold, with nothing handed over: nothing to play.
  useEffect(() => {
    if (slides.length === 0) router.back();
  }, [slides.length, router]);

  const go = useCallback(
    (delta: number) => {
      const next = at + delta;
      if (next >= slides.length) close();
      else setAt(Math.max(0, next));
    },
    [at, slides.length, close],
  );
  const next = useCallback(() => go(1), [go]);

  const play = useCallback(
    (remainingMs: number) => {
      progress.value = withTiming(1, { duration: remainingMs, easing: Easing.linear }, (finished) => {
        if (finished) runOnJS(next)();
      });
      drift.value = withTiming(DRIFT_SCALE, { duration: remainingMs, easing: Easing.linear });
    },
    [progress, drift, next],
  );

  // Each photo starts its bar and its drift from the beginning.
  useEffect(() => {
    progress.value = 0;
    drift.value = 1;
    play(SLIDE_MS);
    return () => {
      cancelAnimation(progress);
      cancelAnimation(drift);
    };
  }, [at, play, progress, drift]);

  // The next photo is already downloading while this one is up.
  useEffect(() => {
    const upcoming = slides[at + 1];
    const source = upcoming ? mediaSource(auth, `/assets/${upcoming.asset.id}/preview`, upcoming.asset.updatedAt) : undefined;
    if (source?.uri) void Image.prefetch(source.uri, { headers: source.headers, cachePolicy: 'memory-disk' }).catch(() => {});
  }, [at, slides, auth]);

  const pause = useCallback(() => {
    cancelAnimation(progress);
    cancelAnimation(drift);
  }, [progress, drift]);
  const resume = useCallback(() => {
    play(Math.max(0, (1 - progress.value) * SLIDE_MS));
  }, [play, progress]);

  const tap = Gesture.Tap()
    .maxDuration(250)
    .onEnd((event, success) => {
      if (success) runOnJS(go)(event.x < width / 3 ? -1 : 1);
    });
  const hold = Gesture.LongPress()
    .minDuration(180)
    .onStart(() => runOnJS(pause)())
    .onFinalize((_event, success) => {
      if (success) runOnJS(resume)();
    });
  const swipeDown = Gesture.Pan()
    .activeOffsetY(14)
    .failOffsetX([-20, 20])
    .onStart(() => runOnJS(pause)())
    .onUpdate((event) => {
      dragY.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      if (dragY.value > height * 0.15 || event.velocityY > 900) {
        runOnJS(close)();
        return;
      }
      dragY.value = withSpring(0, { damping: 22, stiffness: 260 });
      runOnJS(resume)();
    });
  const gesture = Gesture.Race(swipeDown, hold, tap);

  const photoStyle = useAnimatedStyle(() => ({ transform: [{ scale: drift.value }] }));
  const pageStyle = useAnimatedStyle(() => {
    const amount = Math.min(1, dragY.value / (height * 0.5));
    return {
      transform: [{ translateY: dragY.value }, { scale: 1 - amount * 0.25 }],
      borderRadius: amount * radius.xl,
    };
  });
  const backdropStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, dragY.value / (height * 0.5)) }));
  // Grown by a scale, not a width: a width every frame is a layout pass every
  // frame on the old architecture.
  const barStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));

  const seeAll = useCallback(() => {
    if (!memory || !slide) return;
    setViewerAssets(memory.assets);
    router.replace(`/photo/${slide.asset.id}`);
  }, [memory, slide, router]);

  if (!slide || !memory) return <View style={styles.root} />;

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style="light" />
      <Reanimated.View style={[StyleSheet.absoluteFill, styles.root, backdropStyle]} />

      <GestureDetector gesture={gesture}>
        <Reanimated.View style={[styles.fill, styles.page, pageStyle]}>
          <Reanimated.View style={[StyleSheet.absoluteFill, photoStyle]}>
            <Image
              source={mediaSource(auth, `/assets/${slide.asset.id}/preview`, slide.asset.updatedAt)}
              placeholder={mediaSource(auth, `/assets/${slide.asset.id}/thumbnail`, slide.asset.updatedAt)}
              placeholderContentFit="cover"
              onError={retryMediaAuth}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={250}
              cachePolicy="memory-disk"
              recyclingKey={slide.asset.id}
            />
          </Reanimated.View>

          <Scrim from="top" opacity={0.6} />
          <Scrim from="bottom" opacity={0.6} />

          <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
            {/* A bar per photo of this year; the next year starts its own set. */}
            <View style={styles.bars}>
              {Array.from({ length: slide.of }, (_, i) => (
                <View key={i} style={styles.bar}>
                  {i < slide.index && <View style={[styles.barFill, { width: '100%' }]} />}
                  {i === slide.index && <Reanimated.View style={[styles.barFill, styles.barGrowing, barStyle]} />}
                </View>
              ))}
            </View>
            <View style={styles.titleRow}>
              <Text style={styles.title} numberOfLines={1}>
                {storyTitle(memory)}
              </Text>
              <PressableScale onPress={close} hitSlop={12} accessibilityLabel="Close">
                <Ionicons name="close" size={26} color="#fff" />
              </PressableScale>
            </View>
          </View>

          <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.lg }]} pointerEvents="box-none">
            <PressableScale style={styles.seeAll} onPress={seeAll}>
              <Ionicons name="images-outline" size={16} color="#fff" />
              <Text style={styles.seeAllText}>
                See all {memory.assetCount} {memory.assetCount === 1 ? 'photo' : 'photos'}
              </Text>
            </PressableScale>
          </View>
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  root: { flex: 1, backgroundColor: '#000' },
  page: { overflow: 'hidden', backgroundColor: '#000' },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: spacing.md, gap: spacing.md },
  bars: { flexDirection: 'row', gap: 4 },
  bar: { flex: 1, height: 3, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.35)', overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#fff' },
  barGrowing: { width: '100%', transformOrigin: 'left' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  title: { flex: 1, color: '#fff', fontSize: fontSize.md, fontWeight: '600' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  seeAllText: { color: '#fff', fontSize: fontSize.sm, fontWeight: '600' },
});
