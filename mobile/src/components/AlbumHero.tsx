import { useEffect, type ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import Reanimated, { runOnJS, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated';
import { parseHex } from '../lib/ambient';
import { coverScale, frameOnto, layerScale, type Rect } from '../lib/flightMath';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { mediaSource } from '../lib/mediaSource';
import { duration, easeOut, springySoft } from '../lib/motion';
import { useSession } from '../lib/session';
import { spacing } from '../lib/theme';
import { thumbhashSource } from '../lib/thumbhash';
import { imageCache } from '../lib/unlocks';
import type { Album } from '../types';
import { Scrim } from './Scrim';

/** How tall the cover is. */
export const HERO_HEIGHT = 380;
/** How far up it moves for the activity, where the box to write in must clear the keyboard. */
export const HERO_LIFT = 150;

function Cover({ album }: { album: Album }) {
  const auth = useMediaAuth();
  if (!album.coverAssetId || !auth) return null;
  return (
    <Image
      source={mediaSource(auth, `/assets/${album.coverAssetId}/preview`, album.updatedAt)}
      placeholder={
        mediaSource(auth, `/assets/${album.coverAssetId}/thumbnail`, album.updatedAt) ??
        thumbhashSource(album.coverThumbhash)
      }
      placeholderContentFit="cover"
      onError={retryMediaAuth}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      cachePolicy={imageCache()}
    />
  );
}

/** The cover and the fade into the page over the end of it. */
function FadedCover({ album }: { album: Album }) {
  const { palette } = useSession();
  const rgb = parseHex(palette.surfaceBase);
  return (
    <>
      <Cover album={album} />
      <View style={styles.fade}>
        <Scrim from="bottom" opacity={1} smooth color={rgb ? `${rgb.r},${rgb.g},${rgb.b}` : '0,0,0'} />
      </View>
    </>
  );
}

/**
 * The top of an album: its cover from edge to edge, fading into the page, with
 * its name over the end of it. `children` go under the name.
 *
 * It lies over the album's lists and moves with them, so a drag that starts
 * on it has to reach the list underneath: only what can be pressed takes touches.
 */
export function AlbumHero({
  album,
  height,
  coverHidden,
  children,
}: {
  album: Album;
  height: number;
  /** While the cover is still on its way here (GrowingCover). */
  coverHidden: boolean;
  children: ReactNode;
}) {
  const { palette } = useSession();
  const shown = useSharedValue(coverHidden ? 0 : 1);
  useEffect(() => {
    if (!coverHidden) shown.value = withTiming(1, { duration: duration.base, easing: easeOut });
  }, [coverHidden, shown]);
  const childrenStyle = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * 10 }],
  }));
  return (
    <View pointerEvents="box-none">
      <View style={[styles.cover, { height, opacity: coverHidden ? 0 : 1 }]} pointerEvents="none">
        <FadedCover album={album} />
      </View>
      <View style={[styles.text, { paddingTop: height - TITLE_OVERLAP }]} pointerEvents="box-none">
        <View pointerEvents="none" style={coverHidden && styles.hidden}>
          <Text style={[styles.title, { color: palette.textPrimary }]} accessibilityRole="header" numberOfLines={2}>
            {album.name}
          </Text>
        </View>
        <Reanimated.View style={[styles.children, childrenStyle]} pointerEvents="box-none">
          {children}
        </Reanimated.View>
      </View>
    </View>
  );
}

/**
 * The cover growing from where it was tapped into its place at the top of the
 * album, its fade coming in as it goes and the album's name rising over it.
 * Moved by transforms alone, never resized, like a photo (lib/flightMath).
 */
export function GrowingCover({
  album,
  from,
  radius,
  height,
  onLanded,
}: {
  album: Album;
  from: Rect;
  radius: number;
  height: number;
  onLanded: () => void;
}) {
  const { palette } = useSession();
  const { width } = useWindowDimensions();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, springySoft, (finished) => {
      if (finished) runOnJS(onLanded)();
    });
    // Once: it sets off as it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rect = useDerivedValue<Rect>(() => {
    const p = progress.value;
    return {
      x: from.x * (1 - p),
      y: from.y * (1 - p),
      width: from.width + (width - from.width) * p,
      height: from.height + (height - from.height) * p,
    };
  });
  const frameStyle = useAnimatedStyle(() => {
    const at = frameOnto(rect.value, width, height);
    return {
      borderRadius: Math.max(0, radius * (1 - progress.value)) / at.scaleX,
      transform: [
        { translateX: at.translateX },
        { translateY: at.translateY },
        { scaleX: at.scaleX },
        { scaleY: at.scaleY },
      ],
    };
  });
  const coverStyle = useAnimatedStyle(() => {
    const s = layerScale(rect.value, width, height, coverScale(rect.value, width, height));
    return { transform: [{ scaleX: s.scaleX }, { scaleY: s.scaleY }] };
  });
  const fadeStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, progress.value) }));
  const titleStyle = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, (progress.value - 0.45) / 0.55));
    return { opacity: p, transform: [{ translateY: (1 - p) * 18 }] };
  });
  const rgb = parseHex(palette.surfaceBase);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Reanimated.View style={[styles.growing, { width, height }, frameStyle]}>
        <Reanimated.View style={[StyleSheet.absoluteFill, coverStyle]}>
          <Cover album={album} />
        </Reanimated.View>
        <Reanimated.View style={[styles.fade, fadeStyle]}>
          <Scrim from="bottom" opacity={1} smooth color={rgb ? `${rgb.r},${rgb.g},${rgb.b}` : '0,0,0'} />
        </Reanimated.View>
      </Reanimated.View>
      <Reanimated.View style={[styles.growingTitle, { top: height - TITLE_OVERLAP }, titleStyle]}>
        <Text style={[styles.title, { color: palette.textPrimary }]} numberOfLines={2}>
          {album.name}
        </Text>
      </Reanimated.View>
    </View>
  );
}

const TITLE_OVERLAP = 62;

const styles = StyleSheet.create({
  cover: { position: 'absolute', left: 0, right: 0, top: 0 },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '65%' },
  text: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  title: { fontSize: 32, fontWeight: '600', letterSpacing: -0.9 },
  children: { gap: spacing.md },
  hidden: { opacity: 0 },
  growing: { position: 'absolute', left: 0, top: 0, overflow: 'hidden' },
  growingTitle: { position: 'absolute', left: spacing.lg, right: spacing.lg },
});
