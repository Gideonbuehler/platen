import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Stack, useNavigation, useRouter } from 'expo-router';
import { GlassSegments } from '../src/components/GlassControls';
import { LockPrompt } from '../src/components/LockPrompt';
import { PhotoGrid } from '../src/components/PhotoGrid';
import { api } from '../src/lib/api';
import { onGalleryChange } from '../src/lib/galleryChanges';
import { useSession } from '../src/lib/session';
import { fontSize, spacing } from '../src/lib/theme';
import { SECURE } from '../src/lib/unlocks';
import { useUnlocked } from '../src/lib/useUnlocked';
import type { Asset } from '../src/types';

const VIEWS = [
  { key: 'photos', label: 'Photos', icon: 'images-outline' },
  { key: 'deleted', label: 'Deleted', icon: 'trash-outline' },
] as const;

/** Photos seen nowhere else, opened with the account's password. */
export default function SecureScreen() {
  const { palette } = useSession();
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const unlocked = useUnlocked(SECURE);

  const [view, setView] = useState<'photos' | 'deleted'>('photos');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setAssets((await api.securePhotos(view === 'deleted')).items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load these photos.');
    }
  }, [view]);

  const wasOpen = useRef(false);
  useEffect(() => {
    setAssets([]);
    if (unlocked) {
      wasOpen.current = true;
      setLoading(true);
      void load().finally(() => setLoading(false));
      // Deleted or restored here, or in the viewer over this.
      return onGalleryChange((change) => {
        if (change.locks) void load();
      });
    }
    // Locked while a photo was open over this: back to the password.
    if (wasOpen.current && !navigation.isFocused()) router.dismissTo('/secure');
    wasOpen.current = false;
    return undefined;
  }, [unlocked, load, navigation, router]);

  const secure = useMemo(() => ({ trashed: view === 'deleted' }), [view]);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: 'Secure folder' }} />
      {!unlocked ? (
        <LockPrompt
          scope={SECURE}
          title="Secure folder"
          hint="Enter the password you sign in to Platen with."
          label="Your account password"
          account
          open={api.unlockSecure}
        />
      ) : (
        <>
          <View style={styles.views}>
            <GlassSegments options={VIEWS} value={view} onChange={setView} />
          </View>
          {error && <Text style={styles.error}>{error}</Text>}
          <PhotoGrid
            key={view}
            assets={assets}
            secure={secure}
            loading={loading}
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            empty={
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>{view === 'deleted' ? 'Nothing deleted' : 'Nothing in here yet'}</Text>
                <Text style={styles.emptyBody}>
                  {view === 'deleted'
                    ? 'Locked photos you delete wait here for 30 days.'
                    : 'Select photos anywhere in the app and tap the lock.'}
                </Text>
              </View>
            }
          />
        </>
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    views: { padding: spacing.lg },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center', lineHeight: 20 },
    error: {
      margin: spacing.md,
      padding: spacing.md,
      borderRadius: 10,
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
