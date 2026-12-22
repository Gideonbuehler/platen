import { BlurView } from 'expo-blur';
import { Platform, StyleSheet, View } from 'react-native';
import Reanimated, { FadeIn } from 'react-native-reanimated';
import { useSession } from '../lib/session';
import { dark } from '../lib/theme';

/**
 * Glass, filling whatever it is put first inside. The parent clips it
 * (`overflow: 'hidden'` and its own `borderRadius`) and draws what goes on top.
 *
 * A translucent purple, a fine edge, and light along the top of it. iOS blurs
 * what is behind as well. Android does only where asked (`androidBlur`, for the
 * dock): Expo's Android blur is experimental, and draws the whole screen again
 * for every frame it blurs.
 */
export function Glass({
  radius,
  overPhoto = false,
  deep = false,
  androidBlur = false,
}: {
  /** The parent's corner radius, for the edge. */
  radius: number;
  /** Always dark, whatever the theme: in the viewer, or on a photo. */
  overPhoto?: boolean;
  /** The dock, sheets and panels: less of what is behind shows through. */
  deep?: boolean;
  /** Really blur what is behind, on Android too. */
  androidBlur?: boolean;
}) {
  const session = useSession();
  const isDark = overPhoto || session.isDark;
  const palette = overPhoto ? dark : session.palette;
  const blurred = Platform.OS === 'android' && androidBlur;
  // Blurred, the blur does the work of the deep tint, which would hide it.
  const tint = blurred ? palette.glassBlurred : deep ? palette.glassDeep : palette.glass;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {Platform.OS === 'ios' && (
        <BlurView style={StyleSheet.absoluteFill} intensity={deep ? 80 : 60} tint={isDark ? 'dark' : 'light'} />
      )}
      {blurred && (
        // Fades in, so it is not seen to switch on. Its own grey tint grows with
        // `intensity` and the blur with intensity over the factor: a low one of
        // each blurs well and leaves the colour to the tint below.
        <Reanimated.View style={StyleSheet.absoluteFill} entering={FadeIn.duration(180)}>
          <BlurView
            style={StyleSheet.absoluteFill}
            intensity={8}
            blurReductionFactor={0.5}
            tint={isDark ? 'dark' : 'light'}
            experimentalBlurMethod="dimezisBlurView"
          />
        </Reanimated.View>
      )}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tint }]} />
      <View style={[StyleSheet.absoluteFill, styles.edge, { borderRadius: radius, borderColor: palette.glassEdge }]} />
      <View style={[styles.shine, { left: radius * 0.7, right: radius * 0.7, backgroundColor: palette.glassShine }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  edge: { borderWidth: 1 },
  shine: { position: 'absolute', top: 1, height: 1 },
});
