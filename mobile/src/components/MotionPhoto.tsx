import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { runOnJS, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import type { Rect } from '../lib/flightMath';
import { haptic } from '../lib/nativeMedia';

/** The still giving way to the clip once frames are coming. */
const SHOW_MS = 160;
/** And coming back on release. */
const HIDE_MS = 240;

export interface MotionPhotoLayer {
  /** For the photo's hold gesture; absent when there is nothing to play. */
  onHold: ((holding: boolean) => void) | undefined;
  /** Drawn under the photo, in the same frame. */
  behind: ReactNode;
  /** The photo's opacity: it fades out to show the clip under it. */
  photoOpacity: SharedValue<number>;
}

/**
 * Press and hold a motion photo to play its clip, muted, in place; let go and
 * the still comes back.
 *
 * The clip plays under the still and the still fades out over it, rather than
 * the clip fading in over the still: on Android the video draws to a surface
 * of its own that ignores the opacity of the views around it, but anything
 * drawn over it still covers it. The still stays up until frames are coming,
 * so a slow start or a failed download leaves the photo as it was.
 *
 * The player is built only while the photo is held (and through the fade
 * back) and only on the page being looked at: building players for the pages
 * either side stalled swipes (see ActiveVideo in the viewer).
 */
export function useMotionPhoto({
  uri,
  active,
  frame,
}: {
  /** The clip, or null for a photo without one. */
  uri: string | null;
  /** The page being looked at. */
  active: boolean;
  /** Where the photo sits on the page at rest, for the clip to fill. */
  frame: Rect;
}): MotionPhotoLayer {
  const [held, setHeld] = useState(false);
  const [mounted, setMounted] = useState(false);
  const heldRef = useRef(false);
  const photoOpacity = useSharedValue(1);
  const enabled = active && !!uri;

  const onHold = useCallback(
    (holding: boolean) => {
      heldRef.current = holding;
      setHeld(holding);
      if (holding) {
        setMounted(true);
        haptic('longPress');
        return;
      }
      photoOpacity.value = withTiming(1, { duration: HIDE_MS }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    },
    [photoOpacity],
  );

  // Paged away, or the clip gone: straight back to the still, player let go.
  useEffect(() => {
    if (enabled) return;
    heldRef.current = false;
    setHeld(false);
    setMounted(false);
    photoOpacity.value = 1;
  }, [enabled, photoOpacity]);

  const onPlaying = useCallback(() => {
    // A late first frame after letting go must not take the still away again.
    if (heldRef.current) photoOpacity.value = withTiming(0, { duration: SHOW_MS });
  }, [photoOpacity]);

  return {
    onHold: enabled ? onHold : undefined,
    photoOpacity,
    behind:
      mounted && uri ? <MotionClip uri={uri} playing={held} frame={frame} onPlaying={onPlaying} /> : null,
  };
}

/** The clip's player: plays from the start, looping, for as long as it is held. */
function MotionClip({
  uri,
  playing,
  frame,
  onPlaying,
}: {
  uri: string;
  /** Held: false while the still fades back in. */
  playing: boolean;
  frame: Rect;
  /** Frames are coming: the still can give way. */
  onPlaying: () => void;
}) {
  // The address it started with: a token refresh must not reload the clip.
  const [source] = useState(uri);
  const player = useVideoPlayer(source, (instance) => {
    instance.muted = true;
    instance.loop = true;
    // Muted, it has no business pausing someone's music.
    instance.audioMixingMode = 'mixWithOthers';
    instance.timeUpdateEventInterval = 0.05;
    instance.play();
  });

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const onPlayingRef = useRef(onPlaying);
  onPlayingRef.current = onPlaying;
  const shown = useRef(false);

  // The clock moving past zero means a frame is up, which `playingChange`
  // (sent as playback is asked for) does not.
  useEffect(() => {
    const subscription = player.addListener('timeUpdate', ({ currentTime }) => {
      if (shown.current || !playingRef.current || currentTime <= 0) return;
      shown.current = true;
      onPlayingRef.current();
    });
    return () => subscription.remove();
  }, [player]);

  // Held again while the still was coming back: from the start once more.
  useEffect(() => {
    if (!playing || !shown.current) return;
    shown.current = false;
    player.currentTime = 0;
    player.play();
  }, [playing, player]);

  // Sized to the photo rather than the page, so nothing but the clip is ever
  // drawn where the still was: a player's black backing would otherwise show
  // around it. Cover, so a clip a shade off the photo's shape still fills it.
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
    >
      <VideoView
        player={player}
        style={{ width: frame.width, height: frame.height }}
        contentFit="cover"
        nativeControls={false}
      />
    </View>
  );
}
