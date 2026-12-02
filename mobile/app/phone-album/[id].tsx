import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { MenuSheet, type MenuItem } from '../../src/components/MenuSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { showAlert, showError } from '../../src/lib/dialog';
import { readFolderLinks, shareFolder, unlinkFolder, type FolderLink } from '../../src/lib/folderAlbums';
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
  const router = useRouter();
  const styles = makeStyles(palette);

  const [items, setItems] = useState<LocalItem[]>([]);
  const [menu, setMenu] = useState(false);
  const [sharing, setSharing] = useState(false);
  // The Platen album this folder feeds, if it has become one.
  const [linked, setLinked] = useState<FolderLink | null>(null);
  useEffect(() => {
    void readFolderLinks().then((links) => setLinked(links[id] ?? null));
  }, [id]);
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
    } catch {
      // An iPhone refuses to read an album once access is cut back to "Selected photos".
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

  const folderName = title ?? 'this folder';
  const waiting = items.filter((item) => !sent.has(item.id)).length;

  const makeAlbum = () =>
    showAlert(
      `Make “${folderName}” an album in Platen?`,
      `Its ${items.length} ${items.length === 1 ? 'photo' : 'photos'} become an album on your server, so you can share it with people` +
        (waiting > 0 ? `; ${waiting} still need${waiting === 1 ? 's' : ''} uploading first, which happens in the background` : '') +
        `. It then shows under In Platen instead of On this phone, and new photos in the folder join it by themselves. ` +
        `Deleting a photo from the phone does not take it out of the album.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Make album',
          onPress: async () => {
            setSharing(true);
            try {
              const { albumId } = await shareFolder({ id, title: folderName });
              // Straight to inviting people: that is why it was made.
              router.replace(`/album/${albumId}?invite=1`);
            } catch (err) {
              setSharing(false);
              showError('Could not make the album', err);
            }
          },
        },
      ],
      { icon: 'albums-outline' },
    );

  const menuItems: MenuItem[] = linked
    ? [
        { icon: 'albums-outline', label: 'Open in Platen', onPress: () => router.replace(`/album/${linked.albumId}`) },
        {
          icon: 'unlink-outline',
          label: 'Stop adding new photos to the album',
          onPress: () => {
            void unlinkFolder(id).then(() => setLinked(null));
          },
        },
      ]
    : [{ icon: 'people-outline', label: 'Share as a Platen album', onPress: makeAlbum }];

  return (
    <View style={styles.root}>
      <Stack.Screen
        options={{
          title: title ?? 'On this phone',
          headerRight: () => (
            <PressableScale
              onPress={() => setMenu(true)}
              hitSlop={12}
              style={styles.headerButton}
              disabled={sharing || items.length === 0}
              accessibilityLabel="Folder options"
            >
              <Ionicons name="ellipsis-horizontal" size={22} color={palette.textPrimary} />
            </PressableScale>
          ),
        }}
      />
      {menu && <MenuSheet title={folderName} items={menuItems} onClose={() => setMenu(false)} />}
      {sharing && <Text style={styles.working}>Making the album…</Text>}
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
    headerButton: { padding: spacing.xs },
    working: { textAlign: 'center', padding: spacing.sm, color: p.accent, fontSize: fontSize.sm },
    empty: { textAlign: 'center', padding: spacing.xxl, color: p.textSecondary, fontSize: fontSize.md },
  });
