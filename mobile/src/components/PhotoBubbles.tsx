import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { Platform, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { BlurView } from 'expo-blur';
import Reanimated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  LayoutAnimationConfig,
  ReduceMotion,
  useReducedMotion,
} from 'react-native-reanimated';
import { bubblesFor, nameOf } from '../lib/activityFeed';
import { duration } from '../lib/motion';
import { fontSize, spacing } from '../lib/theme';
import { useSession } from '../lib/session';
import { tint } from '../lib/tint';
import type { PhotoSocial } from '../types';
import { Avatar } from './Avatar';

const TINT = Platform.OS === 'ios' ? 'rgba(74,54,158,0.42)' : 'rgba(58,42,122,0.86)';

/** Tells whether a tap at this point of the screen was on a bubble. */
export type BubbleHit = (x: number, y: number) => boolean;

/**
 * What people said about a photo of a shared album, floating over the bottom
 * of it: the caption it was added with and the newest comment, each in a
 * bubble of dark glass with whoever said it. Nothing said, nothing shown.
 *
 * The bubbles never take a touch: swiping, zooming, closing and a video's
 * controls all work through them. The viewer asks `hit` about a tap on the
 * photo instead, and opens the comments when it was on a bubble.
 *
 * Positioned within a layer as large as the photo, so a tap's place on the
 * photo and a bubble's place in the layer are the same numbers.
 */
export function PhotoBubbles({
  assetId,
  social,
  self,
  visible,
  bottom,
  hit,
}: {
  assetId: string;
  social: PhotoSocial | undefined;
  /** Your own account: you are "You". */
  self: string | undefined;
  visible: boolean;
  /** Room to leave for what is under them. */
  bottom: number;
  hit: MutableRefObject<BubbleHit | null>;
}) {
  const still = useReducedMotion();
  const { shown, more } = bubblesFor(visible ? social : null);

  const stack = useRef({ x: 0, y: 0, width: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    stack.current = event.nativeEvent.layout;
  }, []);
  const any = shown.length > 0;
  useEffect(() => {
    hit.current = any
      ? (x, y) => {
          const at = stack.current;
          return x >= at.x && x <= at.x + at.width && y >= at.y && y <= at.y + at.height;
        }
      : null;
    return () => {
      hit.current = null;
    };
  }, [any, hit]);

  // Arriving: up a little as they fade in, one after the other. With Reduce
  // Motion on, they only fade.
  const entering = (index: number) =>
    still
      ? FadeIn.duration(duration.base).reduceMotion(ReduceMotion.Never)
      : FadeInDown.duration(duration.slow + 60)
          // Layout animations take a plain curve, not motion.ts's bezier.
          .easing(Easing.out(Easing.cubic))
          .delay(60 + index * 70)
          .withInitialValues({ opacity: 0, transform: [{ translateY: 10 }, { scale: 0.97 }] });
  const leaving = FadeOut.duration(140).reduceMotion(ReduceMotion.Never);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* A new photo drops the last one's bubbles at once. Faded out, they
          showed over the photo just swiped to for a moment, at full strength. */}
      <LayoutAnimationConfig key={assetId} skipExiting>
      <View style={[styles.stack, { bottom }]} onLayout={onLayout}>
        {shown.map((bubble, index) => (
          <Reanimated.View
            key={`${assetId}:${bubble.id}`}
            entering={entering(index)}
            exiting={leaving}
            style={styles.lift}
            accessible
            accessibilityLabel={`${nameOf(bubble.user, self)}: ${bubble.text}`}
          >
            <View style={styles.bubble}>
              <Glass />
              <Avatar name={bubble.user?.name} id={bubble.user?.id} size={30} />
              <View style={styles.words}>
                <Text style={styles.name} numberOfLines={1}>
                  {nameOf(bubble.user, self)}
                </Text>
                <Text style={styles.text} numberOfLines={shown.length > 1 ? 2 : 4}>
                  {bubble.text}
                </Text>
              </View>
            </View>
          </Reanimated.View>
        ))}
        {more > 0 && (
          <Reanimated.View key={`${assetId}:more`} entering={entering(shown.length)} exiting={leaving} style={styles.more}>
            <Glass />
            <Text style={styles.moreText}>{more === 1 ? '1 more comment' : `${more} more comments`}</Text>
          </Reanimated.View>
        )}
      </View>
      </LayoutAnimationConfig>
    </View>
  );
}

/** The action bar's material: frosted on iOS, a deeper tint on Android, where blur is still experimental. */
function Glass() {
  const { color } = useSession();
  return (
    <>
      {Platform.OS === 'ios' ? (
        <BlurView style={StyleSheet.absoluteFill} intensity={45} tint="dark" />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.sheen]} />
      )}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tint(TINT, color) }]} />
    </>
  );
}

const styles = StyleSheet.create({
  stack: {
    position: 'absolute',
    left: spacing.md,
    maxWidth: 420,
    marginRight: spacing.md,
    alignItems: 'flex-start',
    gap: 6,
  },
  lift: {
    maxWidth: '100%',
    borderRadius: 23,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  bubble: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.sm,
    paddingRight: spacing.lg,
    borderRadius: 23,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  sheen: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.10)', borderRadius: 23 },
  words: { flexShrink: 1 },
  name: { fontSize: 12, lineHeight: 15, fontWeight: '600', color: 'rgba(255,255,255,0.8)' },
  text: { fontSize: fontSize.md, lineHeight: 20, color: '#fff' },
  more: {
    marginLeft: 2,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: 14,
    overflow: 'hidden',
  },
  moreText: { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.8)' },
});
