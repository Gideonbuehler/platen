import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import {
  AMBIENT_FADE_MS,
  dropLeaving,
  glowPaneCurve,
  LEAVING_CURVE,
  nextBackdrop,
  type BackdropFrame,
  type GlowPage,
} from '../lib/ambient';

/**
 * The viewer's ambient glow: the colour of the photo on show, very dark,
 * coming in from the edges of the screen (see lib/ambient).
 *
 * Every page near the current one has a layer: the same edge mask, tinted its
 * colour. Their opacities follow the pager's offset on the native side, so a
 * swipe blends one page's glow into the next as the pages move, with nothing
 * re-rendered. Any other change of photo or colour cross-fades instead.
 *
 * Sits on the viewer's black backdrop and draws nothing where the photo has
 * no colour.
 */

const MASK = require('../../assets/ambient-glow.png');
const FADE_EASING = Easing.inOut(Easing.quad);

interface Props {
  /** The current page and its neighbours, with their glows. */
  pages: readonly GlowPage[];
  current: number;
  /** The pager's horizontal offset in pixels, driven natively. */
  scrollX: Animated.Value;
  pageWidth: number;
}

export function AmbientBackdrop({ pages, current, scrollX, pageWidth }: Props) {
  const [frame, setFrame] = useState<BackdropFrame>(() => nextBackdrop(null, pages, current));
  // Worked out while rendering, so a new layer and the fading-out one appear
  // in the same commit as the page change, with no frame of either missing.
  const next = nextBackdrop(frame, pages, current);
  if (next !== frame) setFrame(next);
  const dropLeavingGlow = useCallback((key: string) => setFrame((shown) => dropLeaving(shown, key)), []);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {next.leaving && (
        <LeavingGlow key={next.leaving.key} id={next.leaving.key} glow={next.leaving.glow} onDone={dropLeavingGlow} />
      )}
      {next.panes.map((pane) => (
        <GlowLayer
          key={pane.key}
          index={pane.index}
          glow={pane.glow}
          fadeIn={pane.fadeIn}
          scrollX={scrollX}
          pageWidth={pageWidth}
        />
      ))}
    </View>
  );
}

function useFadeIn(from: number): Animated.Value {
  const [fade] = useState(() => new Animated.Value(from));
  useEffect(() => {
    if (from === 1) return;
    const animation = Animated.timing(fade, {
      toValue: 1,
      duration: AMBIENT_FADE_MS,
      easing: FADE_EASING,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
    // Only on mount: a layer is rebuilt (new key) rather than re-faded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return fade;
}

const GlowLayer = memo(function GlowLayer({
  index,
  glow,
  fadeIn,
  scrollX,
  pageWidth,
}: {
  index: number;
  glow: string;
  fadeIn: boolean;
  scrollX: Animated.Value;
  pageWidth: number;
}) {
  const fade = useFadeIn(fadeIn ? 0 : 1);
  const opacity = useMemo(
    () =>
      Animated.multiply(
        scrollX.interpolate({ ...glowPaneCurve(index, pageWidth), extrapolate: 'clamp' }),
        fade,
      ),
    [scrollX, index, pageWidth, fade],
  );
  return <Mask glow={glow} opacity={opacity} />;
});

/** The glow on its way out, under the one fading in. */
function LeavingGlow({ id, glow, onDone }: { id: string; glow: string; onDone: (id: string) => void }) {
  const [progress] = useState(() => new Animated.Value(0));
  const opacity = useMemo(() => progress.interpolate(LEAVING_CURVE), [progress]);
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: AMBIENT_FADE_MS,
      easing: FADE_EASING,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) onDone(id);
    });
    return () => animation.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Mask glow={glow} opacity={opacity} />;
}

function Mask({ glow, opacity }: { glow: string; opacity: Animated.AnimatedInterpolation<number> }) {
  return (
    <Animated.Image
      source={MASK}
      resizeMode="stretch"
      // Android fades images in as they load; this one must show at once.
      fadeDuration={0}
      style={[StyleSheet.absoluteFill, styles.mask, { tintColor: glow, opacity }]}
    />
  );
}

const styles = StyleSheet.create({
  mask: { width: '100%', height: '100%' },
});
