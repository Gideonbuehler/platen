import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import * as MediaLibrary from 'expo-media-library';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../src/lib/api';
import { getGalleryLinks } from '../../src/lib/backup';
import {
  dragCrop,
  fitRatio,
  flipHorizontal,
  fractionRatio,
  FULL,
  isCropped,
  isEdited,
  orientedSize,
  pixelCrop,
  rotateClockwise,
  UPRIGHT,
  type Handle,
  type Orientation,
  type Rect,
} from '../../src/lib/cropMath';
import { deleteTargets } from '../../src/lib/deletePlan';
import { saveEditedCopy } from '../../src/lib/editSave';
import { LOCAL_ID_PREFIX, localToAsset } from '../../src/lib/gallery';
import { readLocalItem } from '../../src/lib/localLibrary';
import { useMediaAuth } from '../../src/lib/mediaAuth';
import { downloadOriginal } from '../../src/lib/shareMedia';
import { useSession } from '../../src/lib/session';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import { getViewerAssets } from '../../src/lib/viewer';
import type { Asset } from '../../src/types';

/**
 * The photo editor: crop, rotate and flip, saved as a new photo next to the
 * original (see src/lib/editSave.ts). The geometry is in src/lib/cropMath.ts.
 *
 * The full-size photo is decoded once and kept; everything on screen is a
 * smaller preview, so turning and flipping feel instant even for a 50 MP
 * original. Only Save works on the full size.
 */

const PREVIEW_EDGE = 1600;
/** Smallest crop, as a share of the photo. */
const MIN_CROP = 0.06;
const HANDLE_HIT = 22;

type Aspect = 'free' | 'original' | 'square' | '4:3' | '16:9';
const ASPECTS: { key: Aspect; label: string }[] = [
  { key: 'free', label: 'Free' },
  { key: 'original', label: 'Original' },
  { key: 'square', label: 'Square' },
  { key: '4:3', label: '4:3' },
  { key: '16:9', label: '16:9' },
];

/** Width over height in pixels; 4:3 and 16:9 follow the photo, so a tall photo gets 3:4. */
function pixelRatio(aspect: Aspect, width: number, height: number): number | null {
  const tall = height > width;
  switch (aspect) {
    case 'free':
      return null;
    case 'original':
      return width / height;
    case 'square':
      return 1;
    case '4:3':
      return tall ? 3 / 4 : 4 / 3;
    case '16:9':
      return tall ? 9 / 16 : 16 / 9;
  }
}

interface Shown {
  uri: string;
  width: number;
  height: number;
}

/** Finds the photo being edited: from the viewer's list if it came from there, else afresh. */
async function findAsset(id: string): Promise<Asset> {
  const known = getViewerAssets().find((asset) => asset.id === id);
  if (known) return known;
  if (id.startsWith(LOCAL_ID_PREFIX)) {
    const item = await readLocalItem(id.slice(LOCAL_ID_PREFIX.length));
    if (!item) throw new Error('This photo is no longer on the phone.');
    return localToAsset(item, false);
  }
  return api.asset(id);
}

/** A crop box handle: a corner, a side, or the box itself (to move it). */
function CropHandle({
  handle,
  style,
  onStart,
  onDrag,
  onEnd,
  children,
}: {
  handle: Handle;
  style: object;
  onStart: (handle: Handle) => void;
  onDrag: (handle: Handle, dx: number, dy: number) => void;
  onEnd: () => void;
  children?: React.ReactNode;
}) {
  // Built once, calling through a ref: the crop changes on every frame of a
  // drag, and a gesture rebuilt mid-drag would be cancelled.
  const latest = useRef({ onStart, onDrag, onEnd });
  latest.current = { onStart, onDrag, onEnd };
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onStart(() => latest.current.onStart(handle))
        .onUpdate((event) => latest.current.onDrag(handle, event.translationX, event.translationY))
        .onFinalize(() => latest.current.onEnd()),
    [handle],
  );
  return (
    <GestureDetector gesture={gesture}>
      <View style={style}>{children}</View>
    </GestureDetector>
  );
}

export default function EditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();

  const [asset, setAsset] = useState<Asset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The full-size photo, decoded once; and an upright preview of it.
  const full = useRef<ImageRef | null>(null);
  const [base, setBase] = useState<Shown | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [origin, setOrigin] = useState<{ serverId: string | null; onPhone: boolean } | null>(null);

  const [orientation, setOrientation] = useState<Orientation>(UPRIGHT);
  const [crop, setCrop] = useState<Rect>(FULL);
  const [aspect, setAspect] = useState<Aspect>('free');
  const [dragging, setDragging] = useState(false);
  const [area, setArea] = useState({ width: 0, height: 0 });

  // --- load -------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const found = await findAsset(id);
        if (found.type !== 'image') throw new Error('Only photos can be edited.');
        const { links, backedUp } = await getGalleryLinks();
        const [where] = deleteTargets([found], links, backedUp);

        // The phone's own file when it has one; otherwise the original from Platen.
        let source: string;
        if (where?.phoneId) {
          const info = await MediaLibrary.getAssetInfoAsync(where.phoneId);
          source = info.localUri ?? info.uri;
        } else {
          if (!auth?.token) throw new Error('Connect to your server to edit a photo that is not on this phone.');
          source = await downloadOriginal(found, auth);
        }

        const decoded = await ImageManipulator.manipulate(source).renderAsync();
        const scale = Math.min(1, PREVIEW_EDGE / Math.max(decoded.width, decoded.height));
        const small = await ImageManipulator.manipulate(decoded)
          .resize({ width: Math.round(decoded.width * scale), height: Math.round(decoded.height * scale) })
          .renderAsync();
        const saved = await small.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
        small.release();
        if (cancelled) {
          decoded.release();
          return;
        }
        full.current = decoded;
        const preview = { uri: saved.uri, width: saved.width, height: saved.height };
        setAsset(found);
        setOrigin({ serverId: where?.serverId ?? null, onPhone: where?.phoneId != null });
        setBase(preview);
        setShown(preview);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not open this photo.');
      }
    })();
    return () => {
      cancelled = true;
      full.current?.release();
      full.current = null;
    };
    // `auth` is read once: a refreshed token mid-edit must not reload the photo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // --- turning and flipping the preview -----------------------------------------
  // The new preview, orientation and crop land together, so the crop box is
  // never drawn over the old picture; Rotate and Flip wait while it renders.
  const [turning, setTurning] = useState(false);
  const turn = useCallback(
    async (next: { orientation: Orientation; rect: Rect }) => {
      if (!base) return;
      setTurning(true);
      try {
        let preview = base;
        if (next.orientation.rotation !== 0 || next.orientation.flipped) {
          let context = ImageManipulator.manipulate(base.uri);
          if (next.orientation.flipped) context = context.flip('horizontal');
          if (next.orientation.rotation) context = context.rotate(next.orientation.rotation);
          const rendered = await context.renderAsync();
          const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
          rendered.release();
          preview = { uri: saved.uri, width: saved.width, height: saved.height };
        }
        setShown(preview);
        setOrientation(next.orientation);
        setCrop(next.rect);
      } catch (err) {
        Alert.alert('Could not turn the photo', err instanceof Error ? err.message : 'Unknown error');
      } finally {
        setTurning(false);
      }
    },
    [base],
  );

  const rotate = () => void turn(rotateClockwise(orientation, crop));
  const flip = () => void turn(flipHorizontal(orientation, crop));
  const reset = () => {
    setAspect('free');
    void turn({ orientation: UPRIGHT, rect: FULL });
  };

  // --- the crop box ---------------------------------------------------------------
  const ratio = shown ? pixelRatio(aspect, shown.width, shown.height) : null;
  const fraction = shown && ratio !== null ? fractionRatio(ratio, shown.width, shown.height) : null;

  const chooseAspect = (next: Aspect) => {
    setAspect(next);
    if (!shown) return;
    const pixels = pixelRatio(next, shown.width, shown.height);
    if (pixels !== null) setCrop((current) => fitRatio(current, fractionRatio(pixels, shown.width, shown.height)));
  };

  // Where the photo sits on screen: as large as fits, centred.
  const fit = useMemo(() => {
    if (!shown || area.width === 0) return null;
    const scale = Math.min(area.width / shown.width, area.height / shown.height);
    const width = shown.width * scale;
    const height = shown.height * scale;
    return { width, height, left: (area.width - width) / 2, top: (area.height - height) / 2 };
  }, [shown, area]);

  const dragStart = useRef<Rect>(FULL);
  const onStart = useCallback(
    (_handle: Handle) => {
      dragStart.current = crop;
      setDragging(true);
    },
    [crop],
  );
  const onDrag = useCallback(
    (handle: Handle, dx: number, dy: number) => {
      if (!fit) return;
      setCrop(dragCrop(dragStart.current, handle, dx / fit.width, dy / fit.height, fraction, MIN_CROP));
    },
    [fit, fraction],
  );
  const onEnd = useCallback(() => setDragging(false), []);

  // --- save -------------------------------------------------------------------------
  const save = async () => {
    if (!asset || !origin || !full.current || saving) return;
    setSaving(true);
    try {
      let context = ImageManipulator.manipulate(full.current);
      if (orientation.flipped) context = context.flip('horizontal');
      if (orientation.rotation) context = context.rotate(orientation.rotation);
      if (isCropped(crop)) {
        const size = orientedSize(full.current.width, full.current.height, orientation.rotation);
        context = context.crop(pixelCrop(crop, size.width, size.height));
      }
      const rendered = await context.renderAsync();
      const output = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
      rendered.release();

      const result = await saveEditedCopy(output.uri, {
        serverId: origin.serverId,
        onPhone: origin.onPhone,
        takenAt: asset.takenAt,
        filename: asset.originalFilename,
      });
      router.back();
      Alert.alert(
        'Saved as a copy',
        result.inPlaten
          ? 'The edited photo is next to the original. The original is unchanged.'
          : 'The edited photo is on this phone, and backs up with your other photos. The original is unchanged.',
      );
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Unknown error');
      setSaving(false);
    }
  };

  const edited = isEdited(orientation, crop);
  const freeCrop = fraction === null;

  // --- render -----------------------------------------------------------------------
  const box =
    fit &&
    ({
      left: fit.left + crop.x * fit.width,
      top: fit.top + crop.y * fit.height,
      width: crop.w * fit.width,
      height: crop.h * fit.height,
    } as const);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Cancel">
          <Ionicons name="close" size={26} color="#fff" />
        </Pressable>
        <Text style={styles.title}>Edit</Text>
        <Pressable
          onPress={() => void save()}
          disabled={!edited || saving || turning}
          style={[styles.save, (!edited || saving || turning) && styles.saveDisabled]}
          accessibilityLabel="Save a copy"
        >
          {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveText}>Save copy</Text>}
        </Pressable>
      </View>

      <View style={styles.area} onLayout={(event) => setArea(event.nativeEvent.layout)}>
        {error ? (
          <Text style={styles.message}>{error}</Text>
        ) : !shown || !fit || !box ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <>
            <Image
              source={{ uri: shown.uri }}
              style={{ position: 'absolute', left: fit.left, top: fit.top, width: fit.width, height: fit.height }}
              contentFit="fill"
              cachePolicy="none"
            />

            {/* Everything outside the crop, dimmed. */}
            <View style={[styles.shade, { left: fit.left, top: fit.top, width: fit.width, height: box.top - fit.top }]} />
            <View
              style={[
                styles.shade,
                { left: fit.left, top: box.top + box.height, width: fit.width, height: fit.top + fit.height - box.top - box.height },
              ]}
            />
            <View style={[styles.shade, { left: fit.left, top: box.top, width: box.left - fit.left, height: box.height }]} />
            <View
              style={[
                styles.shade,
                { left: box.left + box.width, top: box.top, width: fit.left + fit.width - box.left - box.width, height: box.height },
              ]}
            />

            <CropHandle handle="move" style={[styles.box, box]} onStart={onStart} onDrag={onDrag} onEnd={onEnd}>
              {dragging && (
                <>
                  <View style={[styles.gridLine, { left: '33.33%', top: 0, bottom: 0, width: 1 }]} />
                  <View style={[styles.gridLine, { left: '66.66%', top: 0, bottom: 0, width: 1 }]} />
                  <View style={[styles.gridLine, { top: '33.33%', left: 0, right: 0, height: 1 }]} />
                  <View style={[styles.gridLine, { top: '66.66%', left: 0, right: 0, height: 1 }]} />
                </>
              )}
            </CropHandle>

            {(['tl', 'tr', 'bl', 'br'] as const).map((corner) => (
              <CropHandle
                key={corner}
                handle={corner}
                style={[
                  styles.corner,
                  {
                    left: (corner.includes('l') ? box.left : box.left + box.width) - HANDLE_HIT,
                    top: (corner.includes('t') ? box.top : box.top + box.height) - HANDLE_HIT,
                  },
                ]}
                onStart={onStart}
                onDrag={onDrag}
                onEnd={onEnd}
              >
                <View style={styles.cornerMark} />
              </CropHandle>
            ))}

            {freeCrop &&
              (['l', 'r', 't', 'b'] as const).map((side) => {
                const vertical = side === 'l' || side === 'r';
                return (
                  <CropHandle
                    key={side}
                    handle={side}
                    style={[
                      styles.side,
                      vertical
                        ? {
                            left: (side === 'l' ? box.left : box.left + box.width) - HANDLE_HIT,
                            top: box.top + box.height / 2 - HANDLE_HIT,
                          }
                        : {
                            left: box.left + box.width / 2 - HANDLE_HIT,
                            top: (side === 't' ? box.top : box.top + box.height) - HANDLE_HIT,
                          },
                    ]}
                    onStart={onStart}
                    onDrag={onDrag}
                    onEnd={onEnd}
                  >
                    <View style={vertical ? styles.sideMarkTall : styles.sideMarkWide} />
                  </CropHandle>
                );
              })}
          </>
        )}
      </View>

      <View style={[styles.tools, { paddingBottom: insets.bottom + spacing.md }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aspects}>
          {ASPECTS.map(({ key, label }) => (
            <Pressable
              key={key}
              onPress={() => chooseAspect(key)}
              style={[styles.chip, aspect === key && styles.chipOn]}
              accessibilityState={{ selected: aspect === key }}
            >
              <Text style={[styles.chipText, aspect === key && styles.chipTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.buttons}>
          <Tool icon="refresh-outline" label="Rotate" onPress={rotate} disabled={!shown || turning} styles={styles} />
          <Tool icon="swap-horizontal-outline" label="Flip" onPress={flip} disabled={!shown || turning} styles={styles} />
          <Tool
            icon="arrow-undo-outline"
            label="Reset"
            onPress={reset}
            disabled={turning || (!edited && aspect === 'free')}
            styles={styles}
          />
        </View>
      </View>
    </View>
  );
}

function Tool({
  icon,
  label,
  onPress,
  disabled,
  styles,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.tool, disabled && styles.toolDisabled]}>
      <Ionicons name={icon} size={22} color="#fff" />
      <Text style={styles.toolText}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    title: { color: '#fff', fontSize: fontSize.md, fontWeight: '600' },
    save: {
      minWidth: 96,
      height: 36,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      backgroundColor: p.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveDisabled: { opacity: 0.4 },
    saveText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    area: { flex: 1, margin: spacing.lg, alignItems: 'center', justifyContent: 'center' },
    message: { color: '#fff', textAlign: 'center', paddingHorizontal: spacing.xl },
    shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.6)' },
    box: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,255,255,0.9)' },
    gridLine: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.45)' },
    corner: {
      position: 'absolute',
      width: HANDLE_HIT * 2,
      height: HANDLE_HIT * 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cornerMark: { width: 16, height: 16, borderRadius: radius.full, backgroundColor: '#fff' },
    side: {
      position: 'absolute',
      width: HANDLE_HIT * 2,
      height: HANDLE_HIT * 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sideMarkTall: { width: 4, height: 22, borderRadius: radius.full, backgroundColor: '#fff' },
    sideMarkWide: { width: 22, height: 4, borderRadius: radius.full, backgroundColor: '#fff' },
    tools: { paddingTop: spacing.sm, gap: spacing.md },
    aspects: { gap: spacing.sm, paddingHorizontal: spacing.lg },
    chip: {
      paddingHorizontal: spacing.md,
      height: 32,
      borderRadius: radius.full,
      justifyContent: 'center',
      backgroundColor: 'rgba(255,255,255,0.1)',
    },
    chipOn: { backgroundColor: '#fff' },
    chipText: { color: '#fff', fontSize: fontSize.sm, fontWeight: '500' },
    chipTextOn: { color: '#000' },
    buttons: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: spacing.lg },
    tool: { alignItems: 'center', gap: 2, minWidth: 64, paddingVertical: spacing.xs },
    toolDisabled: { opacity: 0.35 },
    toolText: { color: '#fff', fontSize: fontSize.xs },
  });
