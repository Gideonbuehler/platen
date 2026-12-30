import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { CaptionSheet } from '../../src/components/CaptionSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { api } from '../../src/lib/api';
import { showError, showToast } from '../../src/lib/dialog';
import { hideLocked } from '../../src/lib/hideLocked';
import { useSession } from '../../src/lib/session';
import type { Album, Asset } from '../../src/types';

/**
 * Adding photos from inside an album: your photos, newest first; tap to pick,
 * then say something with them (shown in a shared album's feed) and add.
 */
export default function AlbumAddScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { palette } = useSession();
  const router = useRouter();

  const [album, setAlbum] = useState<Album | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [picked, setPicked] = useState<Asset[] | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [detail, page] = await Promise.all([api.album(id), api.timeline()]);
        setAlbum(detail);
        setAssets(page.items);
        setCursor(page.nextCursor);
      } catch (err) {
        showError('Could not load your photos', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  const more = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.timeline(cursor);
      setAssets((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch {
      // Scrolling on tries again.
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore]);

  return (
    <View style={[styles.root, { backgroundColor: palette.surfaceBase }]}>
      <Stack.Screen options={{ title: album ? `Add to ${album.name}` : 'Add photos' }} />
      <PhotoGrid
        assets={assets}
        loading={loading}
        onEndReached={more}
        loadingMore={loadingMore}
        selectable
        onPick={setPicked}
        pickLabel={(count) => `Add ${count === 1 ? 'a photo' : `${count} photos`}`}
      />
      {picked && album && (
        <CaptionSheet
          albumName={album.name}
          count={picked.length}
          onClose={() => setPicked(null)}
          onSubmit={async (caption) => {
            const { added } = await api.addToAlbum(album.id, picked.map((asset) => asset.id), caption);
            if (album.locked) await hideLocked(picked.map((asset) => asset.id));
            showToast(
              added === 0 ? 'They were already in it' : `Added ${added === 1 ? 'a photo' : `${added} photos`}`,
              { tone: 'success' },
            );
            router.back();
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
