import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { Stack, useLocalSearchParams } from 'expo-router';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { getGalleryLinks } from '../../src/lib/backup';
import { localToAsset, type LocalItem } from '../../src/lib/gallery';
import { readLocalLibrary } from '../../src/lib/localLibrary';
import { useSession } from '../../src/lib/session';
import { fontSize, spacing } from '../../src/lib/theme';

/**
 * One folder on the phone (Camera, Screenshots, WhatsApp Images…), the way a
 * gallery app shows it. Everything here is the phone's own file; the cloud
 * mark shows which ones are not backed up yet.
 */
export default function PhoneAlbumScreen() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const { palette } = useSession();
  const styles = makeStyles(palette);

  const [items, setItems] = useState<LocalItem[]>([]);
  const [sent, setSent] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const run = useRef<{ cancelled: boolean } | null>(null);

  const read = useCallback(async () => {
    if (run.current) run.current.cancelled = true;
    const signal = { cancelled: false };
    run.current = signal;
    const { links, backedUp } = await getGalleryLinks();
    setSent(new Set([...backedUp, ...Object.keys(links)]));
    try {
      const all = await readLocalLibrary(
        (soFar) => {
          setItems(soFar);
          setLoading(false);
        },
        signal,
        id,
      );
      if (!signal.cancelled) setItems(all);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void read();
    // Deleted here or elsewhere, or a new photo saved into this folder.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = MediaLibrary.addListener(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void read(), 800);
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
      if (run.current) run.current.cancelled = true;
    };
  }, [read]);

  const assets = useMemo(() => items.map((item) => localToAsset(item, sent.has(item.id))), [items, sent]);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: title ?? 'On this phone' }} />
      <PhotoGrid
        assets={assets}
        loading={loading}
        refreshing={refreshing}
        onRefresh={async () => {
          setRefreshing(true);
          await read();
          setRefreshing(false);
        }}
        empty={<Text style={styles.empty}>Nothing in this folder.</Text>}
      />
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    empty: { textAlign: 'center', padding: spacing.xxl, color: p.textSecondary, fontSize: fontSize.md },
  });
