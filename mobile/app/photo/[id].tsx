import { memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Dimensions,
  FlatList,
  Pressable,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../src/lib/api';
import { isLocalOnly, LOCAL_ID_PREFIX, localToAsset } from '../../src/lib/gallery';
import { readLocalItem, readRecentLocal } from '../../src/lib/localLibrary';
import { shareAssets } from '../../src/lib/shareMedia';
import { getGalleryLinks } from '../../src/lib/backup';
import { confirmAndDelete, type DeleteOutcome } from '../../src/lib/deleteMedia';
import { announceChange } from '../../src/lib/galleryChanges';
import { moveToSecureFolder } from '../../src/lib/secureFolder';
import { anyUnlocked, imageCache } from '../../src/lib/unlocks';
import { retryMediaAuth, useMediaAuth } from '../../src/lib/mediaAuth';
import { mediaQueryUrl, mediaSource } from '../../src/lib/mediaSource';
import { thumbhashSource } from '../../src/lib/thumbhash';
import { ZoomableImage } from '../../src/components/ZoomableImage';
import { PhotoBlur } from '../../src/components/PhotoBlur';
import { useMotionPhoto } from '../../src/components/MotionPhoto';
import {
  INFO_SPRING,
  useViewerSwipe,
  type DismissHandlers,
  type InfoHandlers,
} from '../../src/components/viewerSwipe';
import { announceStacksChanged } from '../../src/lib/stacking';
import { getViewerAlbum, getViewerAssets, indexOfAsset, stackOf } from '../../src/lib/viewer';
import { markSaved, saveToPhone } from '../../src/lib/sharedSave';
import { REACTIONS } from '../../src/lib/reactions';
import { PhotoBubbles, type BubbleHit } from '../../src/components/PhotoBubbles';
import { PhotoSocialSheet } from '../../src/components/PhotoSocialSheet';
import { Scrim } from '../../src/components/Scrim';
import { useSession } from '../../src/lib/session';
import { dark as darkPalette, fontSize, radius, spacing } from '../../src/lib/theme';
import type { Asset, PhotoSocial } from '../../src/types';
import { showError, showToast } from '../../src/lib/dialog';
import { springy } from '../../src/lib/motion';
import { ensureInPlaten } from '../../src/lib/platenCopies';
import { PhotoInfo } from '../../src/components/PhotoDetails';
import { PressableScale } from '../../src/components/PressableScale';
import { captureWallClock, placeLine } from '../../src/lib/photoFacts';
import { canTrimVideo, haptic } from '../../src/lib/nativeMedia';
import Reanimated, {
  FadeIn,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { MenuSheet, type MenuItem } from '../../src/components/MenuSheet';
import { VIDEO_CONTROLS_HEIGHT, VideoControls, VideoMuteButton, VideoPlayButton } from '../../src/components/VideoControls';
import { splitActions, viewerActions, type ViewerActionKey } from '../../src/lib/viewerActions';
import { pagerCheck, PAGER_REST_MS, settlePage } from '../../src/lib/pager';
import { autoHideControls, CONTROLS_HIDE_MS } from '../../src/lib/videoChrome';
import {
  aspectOf,
  CLOSE_EASING,
  CLOSE_MS,
  fitRect,
  lastViewerOrigin,
  locateTile,
  OPEN_EASING,
  openTileAt,
  OPEN_MS,
  relativeTo,
  rememberViewerOrigin,
  setHiddenTile,
  takeOpening,
  type Opening,
  type Rect,
} from '../../src/lib/zoomTransition';
import { createFlights, FlyingPhoto, useFlightValues, type Flight } from '../../src/components/FlyingPhoto';
import { AlbumPicker } from '../../src/components/AlbumPicker';
import { launchClose } from '../../src/components/viewerSwipe';
import { Filmstrip, FILMSTRIP_HEIGHT } from '../../src/components/Filmstrip';
import { Glass } from '../../src/components/Glass';
import { GlassButton } from '../../src/components/GlassControls';
import { AmbientBackdrop } from '../../src/components/AmbientBackdrop';
import { tint } from '../../src/lib/tint';
import { ambientFor, DEFAULT_AMBIENT } from '../../src/lib/ambient';
import { useAmbientViewer } from '../../src/lib/ambientSetting';

/**
 * One video page, filling the screen like a photo, with the viewer's own
 * controls over its bottom (VideoControls) in place of the player's.
 *
 * A tap shows or hides the viewer's controls; a swipe down closes and a swipe
 * up shows the info, like a photo (useViewerSwipe).
 *
 * Only the page being looked at has a player (ActiveVideo); the pages either
 * side show the poster. A player is built and torn down on the UI thread,
 * and building one for the page coming into view stalled the swipe part way,
 * with half of each page showing.
 */
function VideoPage({
  uri,
  poster,
  blur,
  isActive,
  width,
  height,
  aspect,
  onTap,
  onReady,
  onPlayer,
  dismiss,
  info,
}: {
  uri: string;
  poster: ImageSource | undefined;
  /** The video's blurred colours (its ThumbHash), under the poster until it has drawn. */
  blur?: ImageSource;
  isActive: boolean;
  width: number;
  height: number;
  /** Width over height of the video, to know where it sits mid-swipe. */
  aspect: number;
  /** Where, on the photo. */
  onTap: (x: number, y: number) => void;
  /** The poster frame has drawn. */
  onReady?: () => void;
  /** The player, as it comes (`here`) and goes. */
  onPlayer?: (player: VideoPlayer, here: boolean) => void;
  dismiss?: DismissHandlers;
  info?: InfoHandlers;
}) {
  const swipe = useViewerSwipe({ width, height, rest: fitRect(aspect, width, height), enabled: true, dismiss, info });
  const tap = useMemo(
    () =>
      Gesture.Tap()
        .runOnJS(true)
        .maxDistance(10)
        .onEnd((event, success) => {
          if (success) onTap(event.x, event.y);
        }),
    [onTap],
  );
  const gesture = useMemo(() => Gesture.Race(swipe.gesture, tap), [swipe.gesture, tap]);
  const [posterDrawn, setPosterDrawn] = useState(false);

  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View style={[{ width, height }, swipe.style]} collapsable={false}>
        {!posterDrawn && <PhotoBlur source={blur} aspect={aspect} width={width} height={height} />}
        {/* Behind the player so the frame is filled while the stream buffers,
            instead of a black rectangle. */}
        <Image
          source={poster}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          cachePolicy={imageCache()}
          onLoad={() => {
            setPosterDrawn(true);
            onReady?.();
          }}
        />
        {isActive && <ActiveVideo uri={uri} width={width} height={height} onPlayer={onPlayer} />}
      </Reanimated.View>
    </GestureDetector>
  );
}

/** The player of the video being looked at: plays as it appears, and is let go as it is paged away from. */
function ActiveVideo({
  uri,
  width,
  height,
  onPlayer,
}: {
  uri: string;
  width: number;
  height: number;
  onPlayer?: (player: VideoPlayer, here: boolean) => void;
}) {
  // The address it started with, so a token refresh mid-video does not hand
  // the player a new source and restart playback from the beginning.
  const [source] = useState(uri);
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    // For the controls' time and seek bar.
    instance.timeUpdateEventInterval = 0.1;
    instance.play();
  });

  useEffect(() => {
    onPlayer?.(player, true);
    return () => onPlayer?.(player, false);
  }, [player, onPlayer]);

  // No touches: taps and swipes go to the page around it.
  return (
    <View style={{ width, height }} pointerEvents="none">
      <VideoView player={player} style={{ width, height }} contentFit="contain" nativeControls={false} />
    </View>
  );
}

/**
 * What a page draws, and so what a closing photo shrinks from: the same
 * image, so it comes straight from memory. A photo prefers the phone's own
 * file; a video's poster prefers Platen's preview, since the phone's copy is
 * the video itself.
 */
function pageImage(item: Asset, auth: ReturnType<typeof useMediaAuth>): ImageSource | undefined {
  const onPhone = item.local ? { uri: item.local.uri } : undefined;
  const serverPreview = isLocalOnly(item) ? undefined : mediaSource(auth, `/assets/${item.id}/preview`, item.updatedAt);
  return item.type === 'video' ? (serverPreview ?? onPhone) : (onPhone ?? serverPreview);
}

/** The photo growing out of its tile to fill the screen. */
function openFlight(
  key: number,
  opening: Opening,
  origin: { x: number; y: number },
  list: Asset[],
  handlers: MutableRefObject<{ start: () => void; landed: () => void }>,
): Flight {
  const current = list.find((item) => item.id === opening.id);
  const screen = Dimensions.get('window');
  const aspect = aspectOf(opening.id, current?.width, current?.height);
  return {
    key,
    source: opening.source,
    placeholder: opening.placeholder,
    aspect,
    from: relativeTo(opening.tile, origin),
    to: fitRect(aspect, screen.width, screen.height),
    duration: OPEN_MS,
    easing: OPEN_EASING,
    onStart: () => handlers.current.start(),
    onLanded: () => handlers.current.landed(),
  };
}

/** The photo passing by as the strip is dragged; its own state, so that a fast drag re-renders nothing else. */
function PassingPhoto({
  show,
  auth,
  width,
  height,
}: {
  show: MutableRefObject<(item: Asset | null) => void>;
  auth: ReturnType<typeof useMediaAuth>;
  width: number;
  height: number;
}) {
  const [item, setItem] = useState<Asset | null>(null);
  show.current = setItem;
  if (!item) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#07060c' }]} pointerEvents="none">
      <Image
        source={
          item.local ? { uri: item.local.uri } : mediaSource(auth, `/assets/${item.id}/thumbnail`, item.updatedAt)
        }
        placeholder={thumbhashSource(item.thumbhash, !!item.local)}
        placeholderContentFit="contain"
        style={{ width, height }}
        contentFit="contain"
        transition={0}
        cachePolicy={imageCache()}
      />
    </View>
  );
}

/** Once a close sets off, takes every touch; its own state, so that starts without re-rendering the viewer. */
function ClosingTouches({
  start,
  onPress,
}: {
  start: MutableRefObject<() => void>;
  onPress: (event: GestureResponderEvent) => void;
}) {
  const [on, setOn] = useState(false);
  start.current = () => setOn(true);
  return on ? <Pressable style={StyleSheet.absoluteFill} onPress={onPress} /> : null;
}

export default function PhotoScreen() {
  // `from`: the address another app opened this photo by, for when the
  // phone's library cannot be read (no photo access yet).
  // `comments`: opened from a comment in a shared album's feed, with the comments showing.
  const { id, from, comments } = useLocalSearchParams<{ id: string; from?: string; comments?: string }>();
  const { palette, user, darkPalette: viewerPalette, color: themeColor } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const styles = stylesFor(palette);

  const { width, height } = Dimensions.get('window');
  const pageWidth = width + PAGE_GAP;
  const pagerRef = useRef<FlatList<Asset>>(null);
  // The action bar's distance from the bottom of the screen.
  const barBottom = Math.max(insets.bottom, spacing.md) + spacing.sm;

  const [assets, setAssets] = useState<Asset[]>(() =>
    indexOfAsset(id) >= 0 ? getViewerAssets() : [],
  );
  const [index, setIndex] = useState(() => Math.max(0, indexOfAsset(id)));
  const [error, setError] = useState<string | null>(null);
  const auth = useMediaAuth();

  // Opened by tapping a tile, the photo grows out of it (startOpen below);
  // opened any other way, the viewer fades in.
  const [opening] = useState(() => takeOpening(id));

  /**
   * Chrome and the info sheet are overlays, never layout.
   *
   * The previous version reserved a quarter of the screen for metadata that
   * was usually hidden, so every photo sat in a letterbox above dead space.
   * Media now fills the screen and everything else floats above it.
   */
  const [chromeVisible, setChromeVisible] = useState(true);
  // While a photo is zoomed in, a drag pans it instead of paging.
  const [zoomed, setZoomed] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  /**
   * Swiping a photo down closes it. The screen is a see-through modal, so as
   * the photo shrinks with the finger the backdrop fades and the grid shows
   * behind it, with the photo's tile left empty for it to drop back into.
   */
  // Opening from a tile, the backdrop starts clear and fades in as the photo grows.
  const dismissProgress = useSharedValue(opening ? 1 : 0);
  const backdropStyle = useAnimatedStyle(() => ({ opacity: 1 - dismissProgress.value }));
  const [swiping, setSwiping] = useState(false);
  // The controls go with the first of a drag down, and are gone for as long as
  // the photo is on its way anywhere: tied to the movement itself, nothing
  // can bring them back over the grid part way.
  // Opening, they come in with the photo from its first movement.
  const arriving = useSharedValue(!!opening);
  const chromeFollowStyle = useAnimatedStyle(() => ({
    opacity: arriving.value
      ? Math.min(1, (1 - dismissProgress.value) * 2.5)
      : 1 - Math.min(1, dismissProgress.value * 6),
  }));
  /**
   * The photo moving between its tile and the full screen, drawn above the
   * pages. While it flies the pages are hidden, and it stands in for them.
   */
  // What the opening photo does as it starts and lands; filled in below.
  const openHandlers = useRef({ start: () => {}, landed: () => {} });
  // With the viewer's corner known from last time, the opening flight is
  // part of the very first render, and sets off as that is committed.
  const [flights] = useState(() => {
    const at = lastViewerOrigin();
    return createFlights(opening && at ? openFlight(1, opening, at, assets, openHandlers) : null);
  });
  const setFlight = flights.set;
  const flightKey = useRef(flights.get()?.key ?? 0);
  const flyValues = useFlightValues();
  const [pagesShown, setPagesShown] = useState(!opening);
  // Opening from a tile, the pages are built only once the photo has landed:
  // building them while it moved was work in the middle of the animation,
  // and what made it stutter.
  const [pagesMounted, setPagesMounted] = useState(!opening);
  // The controls are part of the first render, before the photo sets off, so
  // building them is no gap in its flight. What is not seen at once follows
  // when it has landed.
  const [restMounted, setRestMounted] = useState(!opening);
  // This screen's top-left corner by measureInWindow, to turn tile positions
  // (measured the same way) into its own coordinates.
  // Starts as the last viewer's (it fills the window the same way), so the
  // photo starts moving on the first frame; the fresh measurement follows.
  const origin = useRef<{ x: number; y: number } | null>(lastViewerOrigin());
  const rootRef = useRef<View>(null);

  // Opening from a tile, chromeFollowStyle keeps them clear on the first frame.
  const chrome = useRef(new Animated.Value(1)).current;

  /**
   * The info panel, swiped up from the photo (or opened from Info) and down
   * again. Its position lives on the UI thread and follows the finger; React
   * only hears when it has settled open or closed. It stays mounted, so
   * opening it does not first build it.
   */
  const infoShown = useSharedValue(0);
  const infoHeight = useSharedValue(420);
  const infoOpenRef = useRef(false);
  infoOpenRef.current = infoOpen;
  const openInfo = useCallback(() => {
    setInfoOpen(true);
    infoShown.value = withSpring(1, INFO_SPRING);
  }, [infoShown]);
  const closeInfo = useCallback(() => {
    infoShown.value = withTiming(0, { duration: 220 }, (finished) => {
      if (finished) runOnJS(setInfoOpen)(false);
    });
  }, [infoShown]);
  const info = useMemo<InfoHandlers>(
    () => ({
      progress: infoShown,
      height: infoHeight,
      onDragStart: () => setSwiping(true),
      onOpen: () => {
        setSwiping(false);
        setInfoOpen(true);
      },
      onClose: () => {
        setSwiping(false);
        setInfoOpen(false);
      },
    }),
    [infoShown, infoHeight],
  );
  // A tap on the photo puts the panel away first, and opens the comments when
  // it was on what someone said; otherwise it shows or hides the controls.
  const bubbleHit = useRef<BubbleHit | null>(null);
  const onTapPhoto = useCallback(
    (x: number, y: number) => {
      if (closing.current || dragging.current) return;
      if (infoOpenRef.current) closeInfo();
      else if (bubbleHit.current?.(x, y)) setSocialOpen(true);
      else setChromeVisible((visible) => !visible);
    },
    [closeInfo],
  );

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - infoShown.value) * (infoHeight.value + 80) }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: infoShown.value }));
  // The photo lifts as the panel rises, so it stays in view above it. Once a
  // close has set off, the flying photo stands in for it.
  const pagesGone = useSharedValue(0);
  const liftStyle = useAnimatedStyle(() => ({
    opacity: 1 - pagesGone.value,
    transform: [{ translateY: -infoShown.value * infoHeight.value * 0.45 }],
  }));
  const sheetDrag = Gesture.Pan()
    .activeOffsetY(8)
    .onUpdate((event) => {
      infoShown.value = Math.min(1, Math.max(0, 1 - event.translationY / Math.max(1, infoHeight.value)));
    })
    .onEnd((event) => {
      if (event.velocityY > 500 || infoShown.value < 0.6) {
        infoShown.value = withTiming(0, { duration: 200 }, (finished) => {
          if (finished) runOnJS(setInfoOpen)(false);
        });
      } else {
        infoShown.value = withSpring(1, INFO_SPRING);
      }
    });

  useEffect(() => {
    Animated.timing(chrome, {
      toValue: chromeVisible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [chromeVisible, chrome]);


  useEffect(() => {
    if (assets.length > 0) return;
    void (async () => {
      try {
        if (id.startsWith(LOCAL_ID_PREFIX)) {
          // Opened from outside the app, as by the camera's thumbnail: the
          // phone's newest photos, so swiping goes back through them the way
          // the camera's own viewer would.
          const [{ links, backedUp, locked }, everything] = await Promise.all([getGalleryLinks(), readRecentLocal(300)]);
          const recent = everything.filter((item) => !locked.has(item.id) || `${LOCAL_ID_PREFIX}${item.id}` === id);
          const sent = (phoneId: string) => backedUp.has(phoneId) || phoneId in links;
          let list = recent.map((item) => localToAsset(item, sent(item.id)));
          let at = list.findIndex((item) => item.id === id);
          if (at < 0) {
            const item = await readLocalItem(id.slice(LOCAL_ID_PREFIX.length));
            if (!item) throw new Error('This photo is no longer on the phone.');
            list = [localToAsset(item, sent(item.id))];
            at = 0;
          }
          setAssets(list);
          setIndex(at);
          return;
        }
        setAssets([await api.asset(id)]);
        setIndex(0);
      } catch (err) {
        if (from) {
          router.replace(`/open?uri=${encodeURIComponent(from)}`);
          return;
        }
        setError(err instanceof Error ? err.message : 'Could not load this photo.');
      }
    })();
  }, [id, from, assets.length, router]);

  const asset = assets[index];

  // The video's scrubbing previews, when the server has made them. Kept as
  // one source object so the controls never see a new image to load.
  const storyboardUri =
    asset?.storyboard && !isLocalOnly(asset) ? mediaSource(auth, `/assets/${asset.id}/storyboard`, asset.updatedAt) : undefined;
  const storyboardKey = storyboardUri?.uri;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storyboardSource = useMemo(() => storyboardUri, [storyboardKey]);

  // --- stacks: lookalikes the grid showed as one photo -----------------------
  // The viewer pages through a stack's photos one after another. A strip of
  // them along the bottom shows the whole stack and jumps to any of it; the
  // stack is taken apart only from its own button there.
  const [unstacked, setUnstacked] = useState<Set<string>>(() => new Set());
  const stack = asset && !unstacked.has(asset.id) ? stackOf(asset.id) : null;
  const unstack = useCallback(async () => {
    if (!stack) return;
    try {
      await api.unstack(stack);
      haptic('tick');
      setUnstacked((current) => new Set([...current, ...stack]));
      announceStacksChanged();
      showToast('These photos show on their own now', { tone: 'success', icon: 'layers-outline' });
    } catch (err) {
      showError('Could not unstack them', err);
    }
  }, [stack]);

  // --- shared albums: reactions, comments, captions -------------------------
  // Opened from a shared album, each photo shows the caption it was added
  // with, and takes reactions and comments; others' photos can be saved to
  // the phone (they cannot be edited, favourited or deleted).
  const [sharedAlbum] = useState(getViewerAlbum);
  const [socials, setSocials] = useState<Record<string, PhotoSocial>>({});
  const [socialOpen, setSocialOpen] = useState(!!comments && !!sharedAlbum);
  // Opened to write one, with the keyboard up.
  const [writing, setWriting] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [savingToPhone, setSavingToPhone] = useState(false);
  const inAlbum = !!sharedAlbum && !!asset && !isLocalOnly(asset);
  const social = asset ? socials[asset.id] : undefined;
  const ownPhoto = !asset || asset.ownerId === user?.id || isLocalOnly(asset);

  // The current photo's once a swipe has settled on it, and the ones either
  // side, so what was said about them is there as they are swiped to.
  const socialsAsked = useRef(new Set<string>());
  useEffect(() => {
    if (!sharedAlbum) return;
    const timer = setTimeout(() => {
      for (const near of [assets[index], assets[index + 1], assets[index - 1]]) {
        if (!near || isLocalOnly(near) || socialsAsked.current.has(near.id)) continue;
        const assetId = near.id;
        socialsAsked.current.add(assetId);
        api
          .photoSocial(sharedAlbum.id, assetId)
          .then((next) => setSocials((current) => ({ ...current, [assetId]: next })))
          // Asked again the next time it comes by.
          .catch(() => socialsAsked.current.delete(assetId));
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [sharedAlbum, assets, index]);
  useEffect(() => setReacting(false), [index]);

  const react = useCallback(
    async (emoji: string) => {
      if (!sharedAlbum || !asset) return;
      setReacting(false);
      haptic('confirm');
      const mine = socials[asset.id]?.reactions.find((reaction) => reaction.mine)?.emoji;
      try {
        const reactions = await api.react(sharedAlbum.id, asset.id, mine === emoji ? null : emoji);
        setSocials((current) => {
          const previous = current[asset.id];
          return previous ? { ...current, [asset.id]: { ...previous, reactions } } : current;
        });
      } catch (err) {
        showError('Could not react', err);
      }
    },
    [sharedAlbum, asset, socials],
  );

  const savePhoto = useCallback(async () => {
    if (!asset || savingToPhone) return;
    setSavingToPhone(true);
    try {
      const { saved } = await saveToPhone([asset], sharedAlbum?.name ?? 'Platen');
      if (saved.length === 0) throw new Error('It could not be downloaded.');
      if (sharedAlbum) await markSaved(sharedAlbum.id, saved);
      showToast('Saved to this phone', { tone: 'success', icon: 'download-outline' });
    } catch (err) {
      showError('Could not save it', err);
    } finally {
      setSavingToPhone(false);
    }
  }, [asset, sharedAlbum, savingToPhone]);

  // --- opening: the photo grows out of its tile ---------------------------
  const passShow = useRef<(item: Asset | null) => void>(() => {});
  // The photo the strip came to rest on, until its page has drawn; and the pages that have.
  const awaited = useRef<string | null>(null);
  const drawnPages = useRef(new Set<string>());
  const openStarted = useRef(flights.get() !== null);
  const opened = useRef({ landed: false, drawn: false, done: false });
  // The flying photo goes only once it has landed and the page under it has
  // drawn its own copy, two frames on, so there is never a frame of neither.
  const openKey = useRef(flights.get()?.key ?? -1);
  const finishOpen = useCallback(() => {
    const state = opened.current;
    if (!state.landed || !state.drawn || state.done) return;
    state.done = true;
    setPagesShown(true);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        // Only the opening's own photo: a close may have been readied since.
        setFlight((current) => (current?.key === openKey.current ? null : current));
        setHiddenTile(null);
      }),
    );
  }, []);
  const onActiveDrawn = useCallback(() => {
    opened.current.drawn = true;
    finishOpen();
  }, [finishOpen]);

  openHandlers.current = {
    start: () => {
      if (opening) setHiddenTile(opening.id);
      dismissProgress.value = withTiming(0, { duration: OPEN_MS, easing: OPEN_EASING });
    },
    landed: () => {
      opened.current.landed = true;
      setPagesMounted(true);
      arriving.value = false;
      // What is not on screen yet waits until the photo is still.
      setTimeout(() => {
        if (!closing.current) setRestMounted(true);
      }, 300);
      finishOpen();
      // A page whose photo never loads must not keep the moving photo up.
      setTimeout(() => {
        opened.current.drawn = true;
        finishOpen();
      }, 500);
    },
  };

  // Opened before this viewer's corner was ever measured (the first photo
  // since the app started): it sets off once the measurement is back.
  const startOpen = useCallback(() => {
    if (!opening || openStarted.current || !origin.current) return;
    openStarted.current = true;
    openKey.current = ++flightKey.current;
    setFlight(openFlight(openKey.current, opening, origin.current, assets, openHandlers));
  }, [opening, assets]);

  const measureRoot = useCallback(() => {
    rootRef.current?.measureInWindow((x, y) => {
      origin.current = { x, y };
      rememberViewerOrigin(origin.current);
      startOpen();
    });
  }, [startOpen]);

  // --- closing: the photo shrinks back into its tile -------------------------
  // The grid behind scrolls the tile into view if it is not; with no tile to
  // go to, the photo fades where it is. `dragged` is where a swipe down left
  // the photo, to carry on from there.
  const closing = useRef(false);
  // Leaves once, however many ways ask: the photo landing, the safety timer,
  // a tap on the grid mid-close. A second back would close the next photo
  // the grid has already opened.
  const left = useRef(false);
  const leave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    router.back();
  }, [router]);
  // While closing, this screen is still on top of the grid and takes every
  // touch: a tap meant for the next photo landed here and was lost until
  // the animation had finished. Now it is passed on (see tapWhileClosing).
  const takeTouches = useRef<() => void>(() => {});
  /**
   * A tap while closing is for the grid: this screen steps aside at once,
   * cutting its animation short, and the grid opens whatever was tapped.
   */
  const tapWhileClosing = useCallback(
    (event: GestureResponderEvent) => {
      const at = origin.current;
      setHiddenTile(null);
      leave();
      if (at) openTileAt(at.x + event.nativeEvent.locationX, at.y + event.nativeEvent.locationY);
    },
    [leave],
  );

  // Closing is made ready while the photo is being looked at: the tile is
  // found and the photo that will shrink into it loaded, so a swipe has
  // nothing left to build when it starts, and letting go (or the button) sets
  // it off at once. Done as the drag began, it held the photo still for a
  // tenth of a second just as the finger moved.
  const closeRef = useRef<(dragged?: Rect) => Promise<void>>(async () => {});
  const armedFor = useRef<string | null>(null);
  const arming = useRef(0);
  const closeArmed = useSharedValue(0);
  const closeTarget = useSharedValue<Rect | null>(null);
  const dragging = useRef(false);
  const armClose = useCallback(
    async (current: Asset) => {
      const turn = ++arming.current;
      armedFor.current = null;
      closeArmed.value = 0;
      const tile = await locateTile(current.id);
      if (turn !== arming.current || closing.current || !origin.current) return;
      const target = tile ? relativeTo(tile, origin.current) : null;
      closeTarget.value = target;
      const screen = Dimensions.get('window');
      const aspect = aspectOf(current.id, current.width, current.height);
      armedFor.current = current.id;
      setFlight({
        key: ++flightKey.current,
        source: pageImage(current, auth) ?? { uri: '' },
        aspect,
        from: fitRect(aspect, screen.width, screen.height),
        to: target,
        duration: CLOSE_MS,
        easing: CLOSE_EASING,
        onStart: () => {},
        onLanded: () => {},
        armed: closeArmed,
      });
    },
    [auth, closeArmed, closeTarget, setFlight],
  );
  // Once a swipe between photos has settled, and the opening is quite over:
  // until then the flying photo is still the opening's.
  const looking = assets[index];
  useEffect(() => {
    // What was readied for another photo must not be what a quick flick sets off.
    if (armedFor.current !== looking?.id) closeArmed.value = 0;
    if (!restMounted || !looking) return;
    let timer: ReturnType<typeof setTimeout>;
    const ready = () => {
      if (closing.current) return;
      if (dragging.current || (opening && !opened.current.done)) timer = setTimeout(ready, 300);
      else void armClose(looking);
    };
    timer = setTimeout(ready, 250);
    return () => clearTimeout(timer);
  }, [restMounted, looking, opening, armClose, closeArmed]);

  const leaveAfterLanding = useCallback(() => {
    // Should the photo never land, do not strand the viewer.
    setTimeout(leave, CLOSE_MS + 1500);
    return () => {
      if (left.current) return;
      setHiddenTile(null);
      requestAnimationFrame(() => requestAnimationFrame(leave));
    };
  }, [leave]);
  const landedRef = useRef<() => void>(() => {});

  const dismiss = useMemo(
    () => ({
      progress: dismissProgress,
      onStart: () => {
        // Nothing here may re-render the viewer: the photo is under a moving finger.
        const current = assets[index];
        awaited.current = null;
        passShow.current(null);
        dragging.current = true;
        if (!current) return;
        setHiddenTile(current.id);
        if (armedFor.current !== current.id) {
          void armClose(current);
          return;
        }
        // Ready already; the grid may have changed since, so its tile is looked up again.
        void locateTile(current.id).then((tile) => {
          if (origin.current && !closing.current) closeTarget.value = tile ? relativeTo(tile, origin.current) : null;
        });
      },
      onCancel: () => {
        dragging.current = false;
        setHiddenTile(null);
        // A sideways swipe it cut short may have left the strip between two photos.
        pagerRef.current?.scrollToOffset({ offset: index * pageWidth, animated: true });
      },
      onDismiss: (from: Rect) => {
        dragging.current = false;
        void closeRef.current(from);
      },
      launch: {
        values: flyValues,
        armed: closeArmed,
        target: closeTarget,
        onLaunched: () => {
          dragging.current = false;
          closing.current = true;
          arriving.value = false;
          takeTouches.current();
          landedRef.current = leaveAfterLanding();
        },
        onLanded: () => landedRef.current(),
      },
    }),
    [dismissProgress, assets, index, armClose, closeArmed, closeTarget, flyValues, leaveAfterLanding, pageWidth],
  );

  const close = useCallback(async (dragged?: Rect) => {
    if (closing.current) return;
    closing.current = true;
    arriving.value = false;
    takeTouches.current();
    // Gone at once: fading, the controls were still over the grid after the
    // photo had landed in its tile.
    chrome.setValue(0);
    const current = assets[index];
    if (!current || !origin.current) {
      leave();
      return;
    }
    const screen = Dimensions.get('window');
    const aspect = aspectOf(current.id, current.width, current.height);
    const from = dragged ?? fitRect(aspect, screen.width, screen.height);
    const tile = await locateTile(current.id);
    const to = tile ? relativeTo(tile, origin.current) : null;
    const source = pageImage(current, auth);
    // Tapped through to the grid while the tile was being found: gone already.
    if (left.current) return;
    if (!dragged && armedFor.current === current.id && closeArmed.value === 1) {
      // Readied while it was being looked at: off at once, as from a swipe.
      setHiddenTile(current.id);
      landedRef.current = leaveAfterLanding();
      const { launch } = dismiss;
      runOnUI(() => {
        'worklet';
        pagesGone.value = 1;
        launchClose(launch, from, to, dismissProgress);
      })();
      return;
    }
    setFlight({
      key: ++flightKey.current,
      source: source ?? { uri: '' },
      aspect,
      from,
      to,
      duration: CLOSE_MS,
      easing: CLOSE_EASING,
      onStart: () => {
        pagesGone.value = 1;
        if (to) setHiddenTile(current.id);
        dismissProgress.value = withTiming(1, { duration: CLOSE_MS, easing: CLOSE_EASING });
      },
      // The tile reappears under the landed photo first; this screen goes two
      // frames later, so the photo and the tile are never both missing.
      onLanded: () => {
        if (left.current) return;
        setHiddenTile(null);
        requestAnimationFrame(() => requestAnimationFrame(leave));
      },
    });
    // Should the photo never land, do not strand the viewer.
    setTimeout(leave, CLOSE_MS + 1500);
  }, [assets, index, auth, leave, dismissProgress, chrome, closeArmed, dismiss, leaveAfterLanding, pagesGone, setFlight]);
  closeRef.current = close;

  // Only while this screen is on top: Back in the editor above it is the editor's.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (infoOpen) {
          closeInfo();
          return true;
        }
        void close();
        return true;
      });
      return () => subscription.remove();
    }, [close, infoOpen, closeInfo]),
  );

  // Which photo is current, once a swipe has settled. Updating it part way
  // through, as the next photo crossed 60% of the screen, re-rendered the
  // viewer mid-swipe, which is what made paging stutter.
  // Swiping up or down turns paging off for the drag; if a sideways swipe was
  // under way it stopped part way, between two photos. Whenever such a drag
  // ends, the strip settles back onto the current photo.
  // Not while a finger is on the strip, though: on quick swipes one after
  // another, the last swipe's index can land after the next drag has begun,
  // and pulling the strip back to it then fought the finger.
  useEffect(() => {
    if (swiping || pagerWatch.current.dragging) return;
    pagerRef.current?.scrollToOffset({ offset: index * pageWidth, animated: true });
  }, [swiping, index, pageWidth]);
  // Straight to a photo of the stack, from the strip.
  const positionOf = useMemo(() => new Map(assets.map((item, i) => [item.id, i])), [assets]);
  const jumpTo = useCallback(
    (targetId: string) => {
      const target = positionOf.get(targetId);
      if (target === undefined) return;
      haptic('tick');
      pagerRef.current?.scrollToOffset({ offset: target * pageWidth, animated: false });
      setIndex(target);
    },
    [positionOf, pageWidth],
  );

  // Dragging along the photo strip: photos show as they pass, from the
  // thumbnail the strip already has, over the pages; the pages only move once
  // it has come to rest, on the one it rests on. That photo stays up until its
  // own page has drawn, however long that takes to load, so there is never a
  // gap between the two.
  const passed = useRef<{ next: Asset | null; timer: ReturnType<typeof setTimeout> | null; last: number }>({
    next: null,
    timer: null,
    last: 0,
  });
  const showPassing = useCallback((item: Asset | null) => {
    const state = passed.current;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    state.last = Date.now();
    passShow.current(item);
  }, []);
  const stopPassing = useCallback(() => {
    awaited.current = null;
    showPassing(null);
  }, [showPassing]);
  useEffect(
    () => () => {
      if (passed.current.timer) clearTimeout(passed.current.timer);
    },
    [],
  );
  const onPass = useCallback(
    (at: number) => {
      const item = assets[at];
      if (!item) return;
      awaited.current = null;
      // On a hard flick, only as many as can be seen.
      const state = passed.current;
      state.next = item;
      if (state.timer) return;
      const due = PASSING_MS - (Date.now() - state.last);
      const show = () => {
        haptic('tick');
        showPassing(state.next);
      };
      if (due <= 0) show();
      else state.timer = setTimeout(show, due);
    },
    [assets, showPassing],
  );
  const onPassed = useCallback(
    (at: number) => {
      const item = assets[at];
      if (!item) return stopPassing();
      if (at !== index) jumpTo(item.id);
      if (drawnPages.current.has(item.id)) {
        // Already there underneath; let the pages get to it first.
        showPassing(item);
        awaited.current = item.id;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (awaited.current === item.id) stopPassing();
          }),
        );
        return;
      }
      showPassing(item);
      awaited.current = item.id;
      // One that cannot be loaded at all must not cover its page for good.
      passed.current.timer = setTimeout(() => {
        if (awaited.current === item.id) stopPassing();
      }, 8000);
    },
    [assets, index, jumpTo, showPassing, stopPassing],
  );
  const onPageDrawn = useCallback(
    (assetId: string, drawn: boolean) => {
      if (!drawn) {
        drawnPages.current.delete(assetId);
        return;
      }
      drawnPages.current.add(assetId);
      if (awaited.current !== assetId) return;
      requestAnimationFrame(() => {
        if (awaited.current === assetId) stopPassing();
      });
    },
    [stopPassing],
  );

  // Wherever the strip comes to rest, it is lined up on a page: Android snaps
  // once as the finger lifts, and a snap cut short was never tried again,
  // leaving part of two pages showing (see lib/pager).
  const settleAt = useCallback(
    (offset: number) => {
      const { index: next, aligned } = settlePage(offset, pageWidth, assets.length);
      if (!aligned) pagerRef.current?.scrollToOffset({ offset: next * pageWidth, animated: true });
      setIndex((current) => (next === current ? current : next));
    },
    [pageWidth, assets.length],
  );
  const onSettled = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => settleAt(event.nativeEvent.contentOffset.x),
    [settleAt],
  );
  // And in case no end-of-scroll event comes at all (a lost finger lift, a
  // fling stopped by a stall): a moment after the strip stops, it is checked.
  const pagerWatch = useRef({ offset: 0, movedAt: 0, dragging: false, timer: null as ReturnType<typeof setTimeout> | null });
  const checkPager = useCallback(() => {
    const watch = pagerWatch.current;
    watch.timer = null;
    if (pagerCheck(watch.dragging, Date.now() - watch.movedAt) === 'wait') {
      watch.timer = setTimeout(checkPager, PAGER_REST_MS);
      return;
    }
    watch.dragging = false;
    settleAt(watch.offset);
  }, [settleAt]);
  const watchPager = useCallback(
    (offset: number) => {
      const watch = pagerWatch.current;
      watch.offset = offset;
      watch.movedAt = Date.now();
      if (watch.timer) clearTimeout(watch.timer);
      watch.timer = setTimeout(checkPager, PAGER_REST_MS);
    },
    [checkPager],
  );
  useEffect(
    () => () => {
      if (pagerWatch.current.timer) clearTimeout(pagerWatch.current.timer);
    },
    [],
  );

  /**
   * The ambient look (lib/ambient): the backdrop's glow and the controls'
   * accent take on the current photo's colour. The pager's offset is tracked
   * natively, so the glow blends between two photos as a swipe moves them.
   */
  const ambientOn = useAmbientViewer();
  const scrollX = useRef(new Animated.Value(index * pageWidth)).current;
  const watchPagerRef = useRef(watchPager);
  watchPagerRef.current = watchPager;
  const onPagerScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
        useNativeDriver: true,
        listener: (event: NativeSyntheticEvent<NativeScrollEvent>) =>
          watchPagerRef.current(event.nativeEvent.contentOffset.x),
      }),
    [scrollX],
  );
  // What was said about a photo goes as a swipe takes the photo away, and
  // comes back if the swipe does not go through.
  const bubblesOpacity = useMemo(
    () =>
      Animated.multiply(
        chrome,
        scrollX.interpolate({
          inputRange: [(index - 0.3) * pageWidth, index * pageWidth, (index + 0.3) * pageWidth],
          outputRange: [0, 1, 0],
          extrapolate: 'clamp',
        }),
      ),
    [chrome, scrollX, index, pageWidth],
  );
  // Before the pager is there to report its offset, and when the photos are
  // replaced under it, the glow is told where it stands.
  useEffect(() => {
    scrollX.setValue(index * pageWidth);
    // Not on every page change: a swipe's own scroll events already have it there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollX, pagesMounted, assets.length, pageWidth]);
  const backdropSource = useMemo(
    () =>
      asset
        ? isLocalOnly(asset) && asset.local
          ? { uri: asset.local.uri }
          : mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt)
        : undefined,
    [asset, auth],
  );
  const photoLook = ambientOn && asset ? ambientFor(asset.dominantColor) : DEFAULT_AMBIENT;
  // Without a colour from the photo, the theme's.
  const look =
    photoLook === DEFAULT_AMBIENT
      ? { ...photoLook, accent: viewerPalette.accent, onAccent: viewerPalette.accentContrast }
      : photoLook;

  // The photos either side are fetched ahead, so a swipe lands on a sharp one.
  useEffect(() => {
    for (const offset of [1, -1, 2]) {
      const near = assets[index + offset];
      if (!near || near.type !== 'image' || near.local || isLocalOnly(near)) continue;
      const source = mediaSource(auth, `/assets/${near.id}/preview`, near.updatedAt);
      if (source?.uri) void Image.prefetch(source.uri, { headers: source.headers, cachePolicy: imageCache() }).catch(() => {});
    }
  }, [index, assets, auth]);

  const [favouriting, setFavouriting] = useState(false);
  const toggleFavourite = useCallback(async () => {
    if (!asset || favouriting) return;
    const next = !asset.isFavorite;
    haptic('tick');

    // Only on the phone: favourites live in Platen, so it is backed up first,
    // then shown as Platen's photo from here on.
    if (isLocalOnly(asset)) {
      setFavouriting(true);
      try {
        const { ids } = await ensureInPlaten([asset], () =>
          showToast('Backing it up first…', { icon: 'cloud-upload-outline' }),
        );
        const serverId = ids[0];
        if (!serverId) throw new Error('It could not be backed up.');
        await api.updateAsset(serverId, { isFavorite: true });
        const fromPlaten = await api.asset(serverId).catch(() => null);
        const now: Asset = {
          ...(fromPlaten ?? { ...asset, id: serverId }),
          isFavorite: true,
          local: asset.local ? { ...asset.local, backedUp: true } : undefined,
        };
        setAssets((list) => list.map((item) => (item.id === asset.id ? now : item)));
        announceChange({ replace: { [asset.id]: now }, favourite: { ids: [serverId], value: true } });
        showToast('Backed up and added to favourites', { tone: 'success' });
      } catch (err) {
        showError('Could not add to favourites', err);
      } finally {
        setFavouriting(false);
      }
      return;
    }

    // Optimistic: a heart that waits for a round trip feels broken.
    setAssets((list) =>
      list.map((item) => (item.id === asset.id ? { ...item, isFavorite: next } : item)),
    );
    try {
      await api.updateAsset(asset.id, { isFavorite: next });
      announceChange({ favourite: { ids: [asset.id], value: next } });
    } catch {
      setAssets((list) =>
        list.map((item) => (item.id === asset.id ? { ...item, isFavorite: !next } : item)),
      );
    }
  }, [asset, favouriting]);

  /** Takes what a delete changed out of this viewer, and out of the grids behind it. */
  const applyDelete = useCallback(
    (outcome: DeleteOutcome) => {
      announceChange({ removed: outcome.removed, leftPhone: outcome.leftPhone });
      const removed = new Set(outcome.removed);
      const leftPhone = new Set(outcome.leftPhone);
      setAssets((list) => {
        const next = list
          .filter((item) => !removed.has(item.id))
          .map((item) => {
            if (!leftPhone.has(item.id)) return item;
            const { local: _local, ...rest } = item;
            return rest;
          });
        if (next.length === 0) router.back();
        return next;
      });
      if (removed.size > 0) setIndex((current) => Math.max(0, Math.min(current, assets.length - 2)));
    },
    [assets.length, router],
  );

  const confirmDelete = useCallback(() => {
    if (asset) void confirmAndDelete([asset], applyDelete);
  }, [asset, applyDelete]);

  const [sharing, setSharing] = useState(false);
  const share = useCallback(async () => {
    if (!asset || sharing) return;
    setSharing(true);
    try {
      await shareAssets([asset], auth);
    } catch (err) {
      showError('Could not share', err);
    } finally {
      setSharing(false);
    }
  }, [asset, auth, sharing]);

  const getItemLayout = useCallback(
    (_: unknown, i: number) => ({ length: pageWidth, offset: pageWidth * i, index: i }),
    [pageWidth],
  );

  // The player of the video being looked at, for its controls.
  const [activePlayer, setActivePlayer] = useState<VideoPlayer | null>(null);
  const onPlayer = useCallback(
    (player: VideoPlayer, here: boolean) => setActivePlayer((current) => (here ? player : current === player ? null : current)),
    [],
  );

  const renderPage = useCallback(
    ({ item, index: itemIndex }: { item: Asset; index: number }) => (
      <ViewerPage
        item={item}
        active={itemIndex === index}
        width={width}
        height={height}
        auth={auth}
        onTap={onTapPhoto}
        onZoomedChange={setZoomed}
        dismiss={itemIndex === index ? dismiss : undefined}
        info={itemIndex === index ? info : undefined}
        onDrawn={itemIndex === index ? onActiveDrawn : undefined}
        onPlayer={onPlayer}
        onPageDrawn={onPageDrawn}
      />
    ),
    [index, width, height, auth, onTapPhoto, dismiss, info, onActiveDrawn, onPlayer, onPageDrawn],
  );



  // What the top of the screen says about the photo.
  const place = asset?.exif ? placeLine(asset.exif) : '';
  const taken = asset
    ? captureWallClock(asset.takenAt, asset.takenAtOffset).toLocaleString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
      })
    : '';
  const openComments = useCallback(
    (write: boolean) => {
      closeInfo();
      setWriting(write);
      setSocialOpen(true);
    },
    [closeInfo],
  );

  // --- the action bar ----------------------------------------------------------
  const [moreOpen, setMoreOpen] = useState(false);
  const [albumPick, setAlbumPick] = useState<string[] | null>(null);
  useEffect(() => setMoreOpen(false), [index]);
  const videoControls = asset?.type === 'video' ? activePlayer : null;
  // Where things over the bar start: above the video's controls, over a video.
  // The photos either side run along just over the bar; a stack's own strip goes over it.
  // Nor over a video, whose own controls go there.
  const filmstrip = assets.length > 1 && asset?.type !== 'video';
  const overBar = barBottom + ACTION_BAR_HEIGHT + spacing.sm;
  const overStrip = overBar + (filmstrip ? FILMSTRIP_HEIGHT + spacing.sm : 0);
  const aboveBar = overStrip + (videoControls ? VIDEO_CONTROLS_HEIGHT + spacing.sm : 0);

  // While a video plays, the controls step aside after a few seconds
  // untouched; a tap on the video brings them back, and so does its end.
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [controlsHeld, setControlsHeld] = useState(false);
  const [controlsTouchedAt, setControlsTouchedAt] = useState(0);
  const onControlsActivity = useCallback((held: boolean) => {
    setControlsHeld(held);
    setControlsTouchedAt(Date.now());
  }, []);
  useEffect(() => {
    setControlsHeld(false);
    if (!videoControls) {
      setVideoPlaying(false);
      return;
    }
    setVideoPlaying(videoControls.playing);
    const playing = videoControls.addListener('playingChange', ({ isPlaying }) => setVideoPlaying(isPlaying));
    const ended = videoControls.addListener('playToEnd', () => setChromeVisible(true));
    return () => {
      playing.remove();
      ended.remove();
    };
  }, [videoControls]);
  const hideControls = autoHideControls({
    playing: videoPlaying,
    shown: chromeVisible,
    held: controlsHeld,
    busy: moreOpen || reacting || infoOpen || socialOpen || swiping,
  });
  useEffect(() => {
    if (!hideControls) return;
    const timer = setTimeout(() => setChromeVisible(false), CONTROLS_HIDE_MS);
    return () => clearTimeout(timer);
  }, [hideControls, controlsTouchedAt]);
  const describeAction = (key: ViewerActionKey, item: Asset): ActionSpec => {
    switch (key) {
      case 'react': {
        const mine = social?.reactions.find((reaction) => reaction.mine)?.emoji;
        return {
          key,
          icon: 'heart-outline',
          emoji: mine,
          badge: social?.reactions.reduce((sum, reaction) => sum + reaction.count, 0),
          label: 'React',
          onPress: () => setReacting((open) => !open),
        };
      }
      case 'comments':
        return {
          key,
          icon: 'chatbubble-outline',
          badge: social?.comments.length,
          label: 'Comments',
          onPress: () => openComments(false),
        };
      case 'favourite':
        return isLocalOnly(item)
          ? { key, icon: favouriting ? 'hourglass-outline' : 'heart-outline', label: 'Favourite', onPress: toggleFavourite }
          : {
              key,
              icon: item.isFavorite ? 'heart' : 'heart-outline',
              label: 'Favourite',
              menuLabel: item.isFavorite ? 'Remove from favourites' : 'Add to favourites',
              active: item.isFavorite,
              onPress: toggleFavourite,
            };
      case 'album':
        return {
          key,
          icon: 'albums-outline',
          label: 'Album',
          menuLabel: 'Add to album',
          onPress: () => setAlbumPick([item.id]),
        };
      case 'share':
        return { key, icon: sharing ? 'hourglass-outline' : 'share-outline', label: 'Share', onPress: share };
      case 'save':
        return {
          key,
          icon: savingToPhone ? 'hourglass-outline' : 'download-outline',
          label: 'Save',
          menuLabel: 'Save to this phone',
          onPress: () => void savePhoto(),
        };
      case 'edit':
        return item.type === 'video'
          ? { key, icon: 'cut-outline', label: 'Trim', onPress: () => router.push(`/trim/${item.id}`) }
          : { key, icon: 'crop-outline', label: 'Edit', onPress: () => router.push(`/edit/${item.id}`) };
      case 'info':
        return { key, icon: 'information-circle-outline', label: 'Info', onPress: openInfo };
      case 'backup':
        return item.local?.backedUp
          ? { key, icon: 'cloud-done-outline', label: 'Backed up', onPress: () => router.push('/backup') }
          : {
              key,
              icon: 'cloud-offline-outline',
              label: 'Back up',
              menuLabel: 'Not backed up yet',
              onPress: () => router.push('/backup'),
            };
      case 'secure':
        return {
          key,
          icon: 'lock-closed-outline',
          label: 'Secure',
          menuLabel: 'Move to secure folder',
          onPress: () => moveToSecureFolder([item], () => applyDelete({ removed: [item.id], leftPhone: [] })),
        };
      case 'delete':
        return { key, icon: 'trash-outline', label: 'Delete', destructive: true, onPress: confirmDelete };
    }
  };
  const actions = asset
    ? splitActions(
        viewerActions({
          localOnly: isLocalOnly(asset),
          inAlbum,
          ownPhoto,
          onPhone: !!asset.local,
          video: asset.type === 'video',
          canTrim: canTrimVideo(),
          locked: anyUnlocked(),
        }).map((key) => describeAction(key, asset)),
      )
    : { bar: [], more: [] };

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  if (!asset) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <Reanimated.View style={styles.root} entering={opening ? undefined : FadeIn.duration(260)}>
      <Stack.Screen options={{ headerShown: false }} />
      <View
        ref={rootRef}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        collapsable={false}
        onLayout={measureRoot}
      />
      <Reanimated.View
        style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}
        pointerEvents="none"
      >
        {ambientOn && <AmbientBackdrop source={backdropSource} />}
      </Reanimated.View>

      {/* Behind the pages, which are clear while it flies: over them, it lay
          between the finger and the photos whenever a close was readied. */}
      <FlyingPhoto flights={flights} values={flyValues} />

      {/* ---- Media, edge to edge -------------------------------------- */}
      {/* A little wider than the screen: each page carries a strip of black
          after it, so two photos never touch mid-swipe, and the strip of the
          current page sits just off the right edge. */}
      <Reanimated.View style={liftStyle}>
        {pagesMounted && (
        <Animated.FlatList
          ref={pagerRef}
          style={{ width: pageWidth, opacity: pagesShown ? 1 : 0 }}
          data={assets}
          keyExtractor={(item) => item.id}
          horizontal
          // Snap points rather than pagingEnabled: Android's paging snaps on
          // a fixed, abrupt curve, where these settle with the fling's own
          // deceleration. One photo per swipe, however hard the flick.
          snapToInterval={pageWidth}
          snapToAlignment="start"
          disableIntervalMomentum
          decelerationRate="fast"
          scrollEnabled={!zoomed && !swiping}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={index}
          // Also where the native list starts: initialScrollIndex alone scrolls
          // there after the first frame, and that frame (black, or the first
          // photo) could show as the moving photo stepped aside, as a flash.
          contentOffset={{ x: index * pageWidth, y: 0 }}
          getItemLayout={getItemLayout}
          onMomentumScrollEnd={onSettled}
          onScroll={onPagerScroll}
          // Every frame: the ambient glow follows the offset as the pages move.
          scrollEventThrottle={16}
          onScrollBeginDrag={(event) => {
            pagerWatch.current.dragging = true;
            stopPassing();
            watchPager(event.nativeEvent.contentOffset.x);
          }}
          // Let go exactly on a page, nothing moves on and no momentum ends.
          onScrollEndDrag={(event) => {
            pagerWatch.current.dragging = false;
            watchPager(event.nativeEvent.contentOffset.x);
            if (Math.abs(event.nativeEvent.velocity?.x ?? 1) < 0.01) onSettled(event);
          }}
          extraData={index}
          windowSize={3}
          maxToRenderPerBatch={3}
          initialNumToRender={1}
          renderItem={renderPage}
        />
        )}
      </Reanimated.View>

      <PassingPhoto show={passShow} auth={auth} width={width} height={height} />

      <Reanimated.View style={[StyleSheet.absoluteFill, chromeFollowStyle]} pointerEvents="box-none">
        {/* ---- Top chrome ------------------------------------------------ */}
        <Animated.View
          style={[styles.topBar, { opacity: chrome, paddingTop: insets.top + spacing.sm }]}
          pointerEvents={chromeVisible ? 'auto' : 'none'}
        >
          {/* A gradient rather than a flat bar: icons stay legible over a bright
              photo without stamping a solid slab across the top of it. */}
          <Scrim from="top" opacity={0.65} />
          <GlassButton icon="chevron-down" label="Close" overPhoto onPress={() => void close()} />

          <View style={styles.when} pointerEvents="none">
            {place.length > 0 && (
              <Text style={styles.whenPlace} numberOfLines={1}>
                {place}
              </Text>
            )}
            <Text style={place ? styles.whenTime : styles.whenPlace} numberOfLines={1}>
              {taken}
            </Text>
          </View>

          <View style={styles.pills}>
            {videoControls && asset && <VideoMuteButton key={asset.id} player={videoControls} onActivity={onControlsActivity} />}
            {stack && asset && (
              <View
                style={[styles.stackPill, { backgroundColor: tint(PILL, themeColor) }]}
                accessible
                accessibilityLabel={`Photo ${stack.indexOf(asset.id) + 1} of ${stack.length} in a stack of lookalikes`}
              >
                <Ionicons name="layers-outline" size={14} color="#fff" />
                <Text style={styles.stackPillText}>
                  {stack.indexOf(asset.id) + 1}/{stack.length}
                </Text>
              </View>
            )}

            {/* A photo with a clip in it says so; holding the photo plays it. */}
            {asset?.type === 'image' && asset.motionPhoto && !isLocalOnly(asset) && (
              <View style={[styles.stackPill, { backgroundColor: tint(PILL, themeColor) }]} accessibilityLabel="Motion photo. Press and hold the photo to play it.">
                <Ionicons name="radio-button-on-outline" size={14} color="#fff" />
              </View>
            )}
          </View>

        </Animated.View>

        {/* ---- A shared album: what was said about the photo, and reacting --- */}
        {inAlbum && (
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: bubblesOpacity }]} pointerEvents="none">
            <PhotoBubbles
              assetId={asset.id}
              social={social}
              self={user?.id}
              visible={pagesShown && chromeVisible && !zoomed && !infoOpen && !reacting && !socialOpen}
              bottom={aboveBar + (stack ? STACK_STRIP_HEIGHT + spacing.sm : 0)}
              hit={bubbleHit}
            />
          </Animated.View>
        )}
        {inAlbum && reacting && (
          <View style={[styles.tray, { bottom: aboveBar }]}>
            {REACTIONS.map((emoji) => (
              <PressableScale
                key={emoji}
                scaleTo={0.85}
                style={[styles.trayItem, social?.reactions.some((r) => r.mine && r.emoji === emoji) && styles.trayItemMine]}
                onPress={() => void react(emoji)}
                accessibilityLabel={`React ${emoji}`}
              >
                <Text style={styles.trayEmoji}>{emoji}</Text>
              </PressableScale>
            ))}
          </View>
        )}

        {/* ---- The photos either side ------------------------------------- */}
        {filmstrip && (
          <Animated.View
            style={[styles.filmstrip, { opacity: chrome, bottom: overBar }]}
            pointerEvents={chromeVisible ? 'auto' : 'none'}
          >
            <Reanimated.View entering={FadeIn.duration(220)}>
              <Filmstrip assets={assets} index={index} auth={auth} width={width} onPick={jumpTo} onPass={onPass} onSettle={onPassed} />
            </Reanimated.View>
          </Animated.View>
        )}

        {/* ---- A stack's photos ------------------------------------------ */}
        {stack && asset && (
          <Animated.View
            style={[
              styles.stackStrip,
              { backgroundColor: tint(PILL, themeColor) },
              { opacity: chrome, maxWidth: width - spacing.md * 2, bottom: aboveBar },
            ]}
            pointerEvents={chromeVisible ? 'auto' : 'none'}
          >
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stackStripRow}>
              {stack.map((memberId) => {
                const member = assets[positionOf.get(memberId) ?? -1];
                if (!member) return null;
                const current = memberId === asset.id;
                return (
                  <PressableScale
                    key={memberId}
                    onPress={() => jumpTo(memberId)}
                    style={[styles.stackThumb, current && styles.stackThumbCurrent]}
                    accessibilityLabel={current ? 'This photo' : 'Show this photo'}
                  >
                    <Image
                      source={
                        member.local
                          ? { uri: member.local.uri }
                          : mediaSource(auth, `/assets/${member.id}/thumbnail`, member.updatedAt)
                      }
                      placeholder={thumbhashSource(member.thumbhash, !!member.local)}
                      placeholderContentFit="cover"
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      transition={120}
                      cachePolicy={imageCache()}
                      recyclingKey={member.id}
                    />
                  </PressableScale>
                );
              })}
              <PressableScale
                onPress={() => void unstack()}
                style={styles.unstackButton}
                accessibilityLabel="Unstack: show these photos on their own in Photos"
              >
                <Ionicons name="albums-outline" size={16} color="#fff" />
                <Text style={styles.stackPillText}>Unstack</Text>
              </PressableScale>
            </ScrollView>
          </Animated.View>
        )}

        {/* ---- Play and pause, in the middle of a video --------------------- */}
        {videoControls && asset && (
          <Animated.View
            style={[StyleSheet.absoluteFill, styles.playCentre, { opacity: chrome }]}
            pointerEvents={chromeVisible ? 'box-none' : 'none'}
          >
            <VideoPlayButton key={asset.id} player={videoControls} onActivity={onControlsActivity} />
          </Animated.View>
        )}

        {/* ---- A video's controls, over its bottom ------------------------ */}
        {videoControls && asset && (
          <Animated.View
            style={[styles.videoControls, { opacity: chrome, bottom: overStrip }]}
            pointerEvents={chromeVisible ? 'box-none' : 'none'}
          >
            <VideoControls
              key={asset.id}
              player={videoControls}
              width={Math.min(width - spacing.md * 2, ACTION_BAR_MAX_WIDTH)}
              onActivity={onControlsActivity}
              accent={look.accent}
              storyboard={asset.storyboard ?? null}
              storyboardSource={storyboardSource}
            />
          </Animated.View>
        )}

        {/* ---- Bottom actions -------------------------------------------- */}
        {/* Frosted glass like the tab bar, icons alone to stay slim; past five,
            the rest are under More, in a sheet. */}
        <Animated.View
          style={[
            styles.bottomBar,
            { opacity: chrome, bottom: barBottom, maxWidth: width - spacing.md * 2 },
          ]}
          pointerEvents={chromeVisible ? 'auto' : 'none'}
        >
          <Glass radius={ACTION_BAR_HEIGHT / 2} overPhoto />
          {actions.bar.map(({ key, ...action }) => (
            <Action key={key} {...action} palette={palette} accent={look.accent} onAccent={look.onAccent} />
          ))}
          {actions.more.length > 0 && (
            <Action
              icon="ellipsis-horizontal"
              label="More"
              onPress={() => setMoreOpen(true)}
              palette={palette}
              accent={look.accent}
              onAccent={look.onAccent}
            />
          )}
        </Animated.View>
      </Reanimated.View>
      {albumPick && (
        <AlbumPicker
          assetIds={albumPick}
          onClose={() => setAlbumPick(null)}
          onAdded={(name) => {
            setAlbumPick(null);
            showToast(`Added to ${name}`, { tone: 'success' });
          }}
        />
      )}
      {moreOpen && (
        <MenuSheet
          items={actions.more.map(
            (action): MenuItem => ({
              icon: action.icon,
              label: action.menuLabel ?? action.label,
              onPress: action.onPress,
              destructive: action.destructive,
            }),
          )}
          onClose={() => setMoreOpen(false)}
        />
      )}

      {/* ---- Info panel ------------------------------------------------ */}
      <Reanimated.View style={[styles.scrim, scrimStyle]} pointerEvents={infoOpen ? 'auto' : 'none'}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeInfo} accessibilityLabel="Close info" />
      </Reanimated.View>
      {restMounted && (
        <Reanimated.View
          style={[styles.sheet, { bottom: Math.max(insets.bottom, SHEET_INSET) }, sheetStyle]}
          onLayout={(event) => {
            infoHeight.value = event.nativeEvent.layout.height;
          }}
          pointerEvents={infoOpen ? 'auto' : 'none'}
        >
          <Glass radius={SHEET_RADIUS} deep />
          {/* The top of the panel is its handle: drag it down to put it away. */}
          <GestureDetector gesture={sheetDrag}>
            <View style={styles.grabArea} collapsable={false}>
              <View style={styles.grabber} />
            </View>
          </GestureDetector>
          <PhotoInfo asset={asset} shared={inAlbum} social={social} onComment={openComments} />
        </Reanimated.View>
      )}

      {socialOpen && sharedAlbum && asset && !isLocalOnly(asset) && (
        <PhotoSocialSheet
          albumId={sharedAlbum.id}
          albumOwnerId={sharedAlbum.ownerId}
          asset={asset}
          loaded={social}
          write={writing}
          onClose={() => setSocialOpen(false)}
          onChanged={(next) => setSocials((current) => ({ ...current, [asset.id]: next }))}
        />
      )}

      {/* Closing: every touch goes through to the grid underneath. */}
      <ClosingTouches start={takeTouches} onPress={tapWhileClosing} />
    </Reanimated.View>
  );
}

/** The strip flying past, a new photo shows at most this often. */
const PASSING_MS = 60;
/** Room left black between two photos while swiping. */
const PAGE_GAP = 20;
/** The action bar along the bottom: as tall as the tab bar's, and no wider than this on a tablet. */
const ACTION_BAR_HEIGHT = 46;
const ACTION_WIDTH = 58;
/** The info panel floats this far in from the edges. */
const SHEET_INSET = 8;
const SHEET_RADIUS = 36;
const ACTION_BAR_MAX_WIDTH = 520;
/** The strip of a stack's photos, over the bar. */
const STACK_STRIP_HEIGHT = 52;
/** The viewer is always dark, whatever the app's theme: its colours come from the dark palette. */
const viewerTint = darkPalette;
/** Behind small things over the photo, in violet as the themes expect it (lib/tint). */
const PILL = 'rgba(30,23,50,0.82)';

/** One action on the bar, or under More. */
interface ActionSpec {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** Under the icon: a word or two. */
  label: string;
  /** In the More sheet, where there is room to say more. */
  menuLabel?: string;
  onPress: () => void;
  /** Shown instead of the icon: your reaction to the photo. */
  emoji?: string;
  /** A small count in the corner, from 1. */
  badge?: number;
  /** On, like a favourite: drawn in the accent colour. */
  active?: boolean;
  destructive?: boolean;
}


/**
 * One page of the viewer. Memoised: on a swipe only the two pages whose
 * `active` changes re-render, not every page mounted.
 */
const ViewerPage = memo(function ViewerPage({
  item,
  active,
  width,
  height,
  auth,
  onTap,
  onZoomedChange,
  dismiss,
  info,
  onDrawn,
  onPlayer,
  onPageDrawn,
}: {
  item: Asset;
  active: boolean;
  width: number;
  height: number;
  auth: ReturnType<typeof useMediaAuth>;
  /** The current video's player, as it comes and goes. */
  onPlayer: (player: VideoPlayer, here: boolean) => void;
  /** Where, on the photo. */
  onTap: (x: number, y: number) => void;
  onZoomedChange: (zoomed: boolean) => void;
  dismiss: DismissHandlers | undefined;
  info: InfoHandlers | undefined;
  /** This page's photo has loaded (only the current page is told). */
  onDrawn: (() => void) | undefined;
  /** Any page is: its photo has loaded, or it has gone. */
  onPageDrawn: (assetId: string, drawn: boolean) => void;
}) {
  const loaded = useCallback(() => {
    onPageDrawn(item.id, true);
    onDrawn?.();
  }, [onPageDrawn, onDrawn, item.id]);
  useEffect(() => () => onPageDrawn(item.id, false), [onPageDrawn, item.id]);
  // The phone's own file when it has one: full quality, no download.
  const onPhone = !!item.local;
  const aspect = aspectOf(item.id, item.width, item.height);
  // A motion photo's clip, played while the photo is held. Its player only
  // ever exists on this page while it is the one being looked at.
  const motion = useMotionPhoto({
    uri:
      item.type === 'image' && item.motionPhoto && !isLocalOnly(item)
        ? mediaQueryUrl(auth, `/assets/${item.id}/motion`)
        : null,
    active,
    frame: fitRect(aspect, width, height),
  });

  return (
    <View style={{ width: width + PAGE_GAP, height }}>
      {item.type === 'video' ? (
        <VideoPage
          uri={item.local?.uri ?? mediaQueryUrl(auth, `/assets/${item.id}/original`) ?? ''}
          poster={pageImage(item, auth)}
          blur={thumbhashSource(item.thumbhash)}
          isActive={active}
          width={width}
          height={height}
          aspect={aspect}
          onTap={onTap}
          onReady={loaded}
          onPlayer={onPlayer}
          dismiss={dismiss}
          info={info}
        />
      ) : (
        <ZoomableImage
          source={pageImage(item, auth)}
          // The grid's thumbnail, already in memory: a photo paged to is
          // never a blank frame while its full-size version loads.
          placeholder={onPhone ? undefined : mediaSource(auth, `/assets/${item.id}/thumbnail`, item.updatedAt)}
          // Under both, its colours at once: a photo opened before even its
          // thumbnail has loaded shows a blur of itself, not a black frame.
          blur={thumbhashSource(item.thumbhash, onPhone)}
          aspect={aspect}
          width={width}
          height={height}
          active={active}
          recyclingKey={item.id}
          onTap={onTap}
          onZoomedChange={onZoomedChange}
          onError={item.local ? undefined : retryMediaAuth}
          onLoad={loaded}
          dismiss={dismiss}
          info={info}
          onHold={motion.onHold}
          behind={motion.behind}
          photoOpacity={motion.photoOpacity}
        />
      )}
    </View>
  );
});

/** What the info panel says about a photo. Memoised: it changes only with the photo. */
function Action({
  icon,
  label,
  onPress,
  palette,
  emoji,
  badge,
  active,
  accent,
  onAccent,
}: Omit<ActionSpec, 'key'> & {
  palette: ReturnType<typeof useSession>['palette'];
  /** The ambient accent (lib/ambient), or the palette's. */
  accent: string;
  /** Text on the accent. */
  onAccent: string;
}) {
  const styles = stylesFor(palette);
  const color = active ? accent : '#fff';
  // Just switched on (a favourite, say), the icon pops.
  const pop = useSharedValue(1);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) pop.value = withSequence(withTiming(1.35, { duration: 130 }), withTiming(1, springy));
    wasActive.current = active;
  }, [active, pop]);
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <PressableScale
      style={styles.action}
      scaleTo={0.9}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Reanimated.View style={[styles.actionIcon, popStyle]}>
        {emoji ? <Text style={styles.actionEmoji}>{emoji}</Text> : <Ionicons name={icon} size={22} color={color} />}
        {!!badge && (
          <View style={[styles.actionBadge, { backgroundColor: accent }]}>
            <Text style={[styles.actionBadgeText, { color: onAccent }]}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        )}
      </Reanimated.View>
    </PressableScale>
  );
}

/**
 * The screen's styles, made once per theme. Making them on every render, in
 * the screen and again in every button and info row, was a large share of
 * the work each time anything on this screen changed.
 */
const styleCache = new WeakMap<object, ReturnType<typeof makeStyles>>();
function stylesFor(p: ReturnType<typeof useSession>['palette']): ReturnType<typeof makeStyles> {
  let styles = styleCache.get(p);
  if (!styles) {
    styles = makeStyles(p);
    styleCache.set(p, styles);
  }
  return styles;
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    // See-through: the black is the backdrop layer, which a swipe down fades.
    root: { flex: 1 },
    backdrop: { backgroundColor: '#000' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' },
    error: { color: p.danger, fontSize: fontSize.sm, padding: spacing.xl, textAlign: 'center' },

    topBar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.xl,
    },
    when: { flex: 1, alignItems: 'center', gap: 1 },
    whenPlace: { fontSize: fontSize.md, fontWeight: '600', letterSpacing: -0.2, color: '#fff' },
    whenTime: { fontSize: fontSize.xs + 1, color: 'rgba(255,255,255,0.75)' },
    stackPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      height: 32,
      paddingHorizontal: 10,
      borderRadius: radius.full,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'rgba(255,255,255,0.14)',
    },
    stackPillText: { color: '#fff', fontSize: fontSize.xs, fontWeight: '600' },
    // As wide as the button across from it at least, so the date between them is in the middle.
    pills: { minWidth: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
    filmstrip: { position: 'absolute', left: 0, right: 0, height: FILMSTRIP_HEIGHT },
    stackStrip: {
      position: 'absolute',
      alignSelf: 'center',
      padding: 4,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'rgba(255,255,255,0.14)',
    },
    stackStripRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    stackThumb: {
      width: 44,
      height: 44,
      borderRadius: radius.sm,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: 'transparent',
      opacity: 0.7,
    },
    stackThumbCurrent: { borderColor: '#fff', opacity: 1 },
    unstackButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      height: 44,
      paddingHorizontal: spacing.sm,
      marginLeft: 2,
    },

    // Frosted glass, as the tab bar is, with every action labelled. Over a
    // photo on black whatever the theme, so dark glass and white text.
    bottomBar: {
      position: 'absolute',
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      height: ACTION_BAR_HEIGHT,
      paddingHorizontal: spacing.xs,
      borderRadius: ACTION_BAR_HEIGHT / 2,
      overflow: 'hidden',
    },
    playCentre: { alignItems: 'center', justifyContent: 'center' },
    videoControls: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
    action: {
      width: ACTION_WIDTH,
      flexShrink: 1,
      height: ACTION_BAR_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
    },
    actionIcon: { width: 32, height: 24, alignItems: 'center', justifyContent: 'center' },
    actionEmoji: { fontSize: 19 },
    actionBadge: {
      position: 'absolute',
      top: -4,
      right: -4,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 3,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: viewerTint.accent,
      borderWidth: 1.5,
      borderColor: 'rgba(24,24,30,1)',
    },
    actionBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
    tray: {
      position: 'absolute',
      alignSelf: 'center',
      flexDirection: 'row',
      gap: 2,
      padding: 4,
      borderRadius: radius.full,
      backgroundColor: 'rgba(30,23,50,0.94)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'rgba(255,255,255,0.18)',
    },
    trayItem: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
    trayItemMine: { backgroundColor: 'rgba(255,255,255,0.18)' },
    trayEmoji: { fontSize: 26 },

    scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.5)' },
    sheet: {
      position: 'absolute',
      left: SHEET_INSET,
      right: SHEET_INSET,
      maxHeight: '62%',
      borderRadius: SHEET_RADIUS,
      overflow: 'hidden',
    },
    grabArea: { paddingTop: spacing.sm, paddingBottom: spacing.xs, alignItems: 'center' },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 5,
      marginTop: spacing.sm,
      borderRadius: radius.full,
      backgroundColor: p.grabber,
    },
  });
