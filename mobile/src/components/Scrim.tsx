import { Image, StyleSheet, View } from 'react-native';

const FADE = require('../../assets/fade.png');
const FADE_SMOOTH = require('../../assets/fade-smooth.png');

/**
 * A vertical gradient, darkest at one edge and clear at the other.
 *
 * Deliberately not expo-linear-gradient. That is a native module, and adding
 * one means every installed build needs a native rebuild before the app will
 * even open the screen that uses it. Instead it is a small picture of a fade,
 * tinted and stretched. (It was once a stack of translucent bands, whose edges
 * showed as lines across a photo wherever the fade was strong.)
 */
export function Scrim({
  from,
  opacity = 0.7,
  color = '0,0,0',
  smooth = false,
}: {
  /** Which edge is darkest. */
  from: 'top' | 'bottom';
  /** Alpha at the darkest edge. */
  opacity?: number;
  /** "r,g,b". */
  color?: string;
  /** Eases at the dark edge too, for a photo that melts into the page there. */
  smooth?: boolean;
}) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image
        source={smooth ? FADE_SMOOTH : FADE}
        fadeDuration={0}
        resizeMode="stretch"
        style={[styles.fade, { tintColor: `rgb(${color})`, opacity }, from === 'top' && styles.flipped]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { width: '100%', height: '100%' },
  flipped: { transform: [{ rotate: '180deg' }] },
});
