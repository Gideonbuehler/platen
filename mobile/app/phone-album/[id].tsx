import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { MenuSheet, type MenuItem } from '../../src/components/MenuSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { showAlert, showError, showToast } from '../../src/lib/dialog';
import { folderMirror, mirrorFolder, stopMirroring } from '../../src/lib/albumMirror';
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
  // The Platen album mirroring this folder, if there is one, and whether the person stopped it.
  const [mirror, setMirror] = useState<{ albumId: string | null; stopped: boolean }>({ albumId: null, stopped: false });
  useEffect(() => {
    void folderMirror(id).then(setMirror);
  }, [id]);
  const [sent, setSent] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const run = useRef<{ cancelled: boolean } | null>(null);

  const read = useCallback(async () => {
    if (run.current) run.current.cancelled = true;
    const signal = { cancelled: false };
    run.current = signal;
    const { links, backedUp, locked } = await getGalleryLinks();
    // Behind a password in Platen: not shown here either.
    const open = (list: LocalItem[]) => list.filter((item) => !locked.has(item.id));
    setSent(new Set([...backedUp, ...Object.keys(links)]));
    try {
      const all = await readLocalLibrary(
        (soFar) => {
          setItems(open(soFar));
          setLoading(false);
        },
        signal,
        id,
      );
      if (!signal.cancelled) setItems(open(all));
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

  const startMirroring = () =>
    showAlert(
      `Mirror “${folderName}” in Platen?`,
      `It becomes a private album in Platen, kept in step with this folder, ready to share. Its photos join it as they are backed up` +
        (waiting > 0 ? ` (${waiting} still to go; the album can back them up straight away)` : '') +
        '.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mirror',
          onPress: async () => {
            setSharing(true);
            try {
              const albumId = await mirrorFolder(id);
              if (!albumId) throw new Error('The album could not be made yet. Check the connection to your server.');
              router.replace(`/album/${albumId}`);
            } catch (err) {
              setSharing(false);
              showError('Could not mirror the folder', err);
            }
          },
        },
      ],
      { icon: 'albums-outline' },
    );

  const albumId = mirror.albumId;
  const menuItems: MenuItem[] = albumId
    ? [
        { icon: 'albums-outline', label: 'Open in Platen', onPress: () => router.replace(`/album/${albumId}`) },
        {
          icon: 'phone-portrait-outline',
          label: 'Stop mirroring',
          onPress: () => {
            void stopMirroring(id)
              .then(() => {
                setMirror({ albumId: null, stopped: true });
                showToast('The album stays in Platen as it is');
              })
              .catch((err) => showError('Could not stop mirroring', err));
          },
        },
      ]
    : [
        {
          icon: 'albums-outline',
          label: mirror.stopped ? 'Mirror in Platen again' : 'Mirror in Platen',
          onPress: startMirroring,
        },
      ];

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
