import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import * as MediaLibrary from 'expo-media-library';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../src/lib/api';
import { getGalleryLinks } from '../../src/lib/backup';
import {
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
import { showError, showToast } from '../../src/lib/dialog';
import { CropOverlay } from '../../src/components/CropOverlay';
import { PressableScale } from '../../src/components/PressableScale';
import { haptic } from '../../src/lib/nativeMedia';

/**
 * The photo editor: crop, rotate and flip, saved as a new photo next to the
 * original (see src/lib/editSave.ts). The geometry is in src/lib/cropMath.ts.
 *
 * The full-size photo is decoded once and kept; everything on screen is a
 * smaller preview, so turning and flipping feel instant even for a 50 MP
 * original. Only Save works on the full size.
 */

const PREVIEW_EDGE = 1600;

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
        showError('Could not turn the photo', err);
      } finally {
        setTurning(false);
      }
    },
    [base],
  );

  const rotate = () => {
    haptic('tick');
    void turn(rotateClockwise(orientation, crop));
  };
  const flip = () => {
    haptic('tick');
    void turn(flipHorizontal(orientation, crop));
  };
  const reset = () => {
    setAspect('free');
    void turn({ orientation: UPRIGHT, rect: FULL });
  };

  // --- the crop box ---------------------------------------------------------------
  const ratio = shown ? pixelRatio(aspect, shown.width, shown.height) : null;
  const fraction = shown && ratio !== null ? fractionRatio(ratio, shown.width, shown.height) : null;

  const chooseAspect = (next: Aspect) => {
    haptic('tick');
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
      showToast(result.inPlaten ? 'Saved as a copy, next to the original' : 'Saved as a copy on this phone', {
        tone: 'success',
      });
    } catch (err) {
      showError('Could not save', err);
      setSaving(false);
    }
  };

  const edited = isEdited(orientation, crop);

  // --- render -----------------------------------------------------------------------
  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale onPress={() => router.back()} hitSlop={12} accessibilityLabel="Cancel">
          <Ionicons name="close" size={26} color="#fff" />
        </PressableScale>
        <Text style={styles.title}>Edit</Text>
        <PressableScale
          onPress={() => void save()}
          disabled={!edited || saving || turning}
          style={[styles.save, (!edited || saving || turning) && styles.saveDisabled]}
          accessibilityLabel="Save a copy"
        >
          {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveText}>Save copy</Text>}
        </PressableScale>
      </View>

      <View style={styles.area} onLayout={(event) => setArea(event.nativeEvent.layout)}>
        {error ? (
          <Text style={styles.message}>{error}</Text>
        ) : !shown || !fit ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <>
            <Image
              source={{ uri: shown.uri }}
              style={{ position: 'absolute', left: fit.left, top: fit.top, width: fit.width, height: fit.height }}
              contentFit="fill"
              cachePolicy="none"
              // A turned or flipped preview fades in over the last one.
              transition={180}
            />

            <CropOverlay fit={fit} crop={crop} ratio={fraction} onCommit={setCrop} />
          </>
        )}
      </View>

      <View style={[styles.tools, { paddingBottom: insets.bottom + spacing.md }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aspects}>
          {ASPECTS.map(({ key, label }) => (
            <PressableScale
              key={key}
              onPress={() => chooseAspect(key)}
              style={[styles.chip, aspect === key && styles.chipOn]}
              accessibilityState={{ selected: aspect === key }}
            >
              <Text style={[styles.chipText, aspect === key && styles.chipTextOn]}>{label}</Text>
            </PressableScale>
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
    <PressableScale onPress={onPress} disabled={disabled} style={[styles.tool, disabled && styles.toolDisabled]}>
      <Ionicons name={icon} size={22} color="#fff" />
      <Text style={styles.toolText}>{label}</Text>
    </PressableScale>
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
