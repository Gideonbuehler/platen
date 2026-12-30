import { memo } from 'react';
import { PixelRatio, View, type StyleProp, type ViewStyle } from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import type { VideoStoryboard } from '../types';
import { spriteOffset, spriteSize } from '../lib/storyboard';
import { imageCache } from '../lib/unlocks';

/**
 * One frame of a video's storyboard, `width` × `height` points.
 *
 * The whole storyboard image is drawn at a fixed size inside a box that clips
 * all but one frame, and only moved to change frames: the image is loaded
 * once and never resized, however fast a finger scrubs.
 */
export const StoryboardFrame = memo(function StoryboardFrame({
  board,
  source,
  frame,
  width,
  height,
  scale,
  style,
  onLoad,
  onError,
}: {
  board: VideoStoryboard;
  source: ImageSource;
  frame: number;
  width: number;
  height: number;
  /** How many points each pixel of a frame is drawn at. */
  scale: number;
  style?: StyleProp<ViewStyle>;
  onLoad?: () => void;
  onError?: () => void;
}) {
  const sprite = spriteSize(board, scale);
  const offset = spriteOffset(frame, board, scale);
  return (
    <View style={[{ width, height, overflow: 'hidden' }, style]}>
      <Image
        source={source}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: sprite.width,
          height: sprite.height,
          // Whole device pixels, so no sliver of the next frame shows at an edge.
          transform: [
            { translateX: PixelRatio.roundToNearestPixel(offset.x) },
            { translateY: PixelRatio.roundToNearestPixel(offset.y) },
          ],
        }}
        contentFit="fill"
        cachePolicy={imageCache()}
        transition={0}
        onLoad={onLoad}
        onError={onError}
      />
    </View>
  );
});
