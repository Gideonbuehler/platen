import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlbumActivity } from '../../src/components/AlbumActivity';
import { AlbumPeopleSheet } from '../../src/components/AlbumPeopleSheet';
import { AvatarStack } from '../../src/components/Avatar';
import { MenuSheet, type MenuItem } from '../../src/components/MenuSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { PromptSheet } from '../../src/components/PromptSheet';
import { api } from '../../src/lib/api';
import { mirrorDetails, stopMirroring, syncPhoneAlbums } from '../../src/lib/albumMirror';
import { backupNow } from '../../src/lib/backup';
import { showAlert, showError, showToast } from '../../src/lib/dialog';
import { isShared, textInvite } from '../../src/lib/invite';
import { useSession } from '../../src/lib/session';
import { shareAlbumLink } from '../../src/lib/shareLink';
import { isAutoSaving, markSaved, runAutoSave, saveToPhone, setAutoSaving } from '../../src/lib/sharedSave';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import { setViewerAlbum, setViewerAssets, type ViewerAlbum } from '../../src/lib/viewer';
import type { Album, Asset } from '../../src/types';

/**
 * One album. A shared one has two sides: its photos, and its activity (what
 * people added and said, and a box to say something). Anyone who can add to
 * it can invite people by text; its owner also renames, deletes and makes
 * public links; anyone else can leave. Photos others added can be saved to
 * the phone, by hand or as they arrive.
 */
export default function AlbumScreen() {
  // `invite`: just made from a phone folder to be shared, so the People sheet opens.
  const { id, tab, invite } = useLocalSearchParams<{ id: string; tab?: string; invite?: string }>();
  const { palette, user } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const [album, setAlbum] = useState<Album | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'menu' | 'rename' | 'people' | null>(null);
  const [view, setView] = useState<'photos' | 'activity'>(tab === 'activity' ? 'activity' : 'photos');
  const [autoSave, setAutoSave] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  /** Set when the album mirrors an album on this phone. */
  const [mirror, setMirror] = useState<Awaited<ReturnType<typeof mirrorDetails>>>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [detail, page] = await Promise.all([api.album(id), api.albumAssets(id)]);
      setAlbum(detail);
      setAssets(page.items);
      void mirrorDetails(detail)
        .then(setMirror)
        .catch(() => setMirror(null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this album.');
    }
  }, [id]);

  useEffect(() => {
    void load().finally(() => setLoading(false));
    void isAutoSaving(id).then(setAutoSave);
  }, [load, id]);

  const invited = useRef(false);
  useEffect(() => {
    if (invite && album?.canEdit && !invited.current) {
      invited.current = true;
      setSheet('people');
    }
  }, [invite, album]);

  // Back from adding photos: show them. (Not on coming back from the photo
  // viewer: reloading under a photo shrinking back into its tile shook it.)
  const reloadOnFocus = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!reloadOnFocus.current) return;
      reloadOnFocus.current = false;
      void load();
    }, [load]),
  );

  const owned = album !== null && album.ownerId === user?.id;
  const shared = album !== null && isShared(album, user?.id);
  const viewerAlbum = useMemo<ViewerAlbum | null>(
    () => (album && shared ? { id: album.id, name: album.name, ownerId: album.ownerId } : null),
    [album, shared],
  );

  const onRemoved = useCallback(
    (ids: string[]) => {
      // Someone it is shared with only takes out their own: the server knows which.
      if (!owned) {
        void load();
        return;
      }
      const gone = new Set(ids);
      setAssets((list) => list.filter((asset) => !gone.has(asset.id)));
      setAlbum((current) => (current ? { ...current, assetCount: Math.max(0, current.assetCount - ids.length) } : current));
    },
    [owned, load],
  );
  const gridAlbum = useMemo(
    () => (album && album.canEdit ? { id: album.id, name: album.name, onRemoved } : undefined),
    [album, onRemoved],
  );

  // From the activity feed: the album's photos, opened at that one.
  const openPhoto = useCallback(
    (assetId: string, options?: { comments?: boolean }) => {
      setViewerAssets(assets);
      setViewerAlbum(viewerAlbum);
      router.push(`/photo/${assetId}${options?.comments ? '?comments=1' : ''}`);
    },
    [assets, viewerAlbum, router],
  );
  const addPhotos = useCallback(() => {
    reloadOnFocus.current = true;
    router.push(`/album-add/${id}`);
  }, [router, id]);

  const others = useMemo(() => assets.filter((asset) => asset.ownerId !== user?.id), [assets, user?.id]);

  const saveAll = async () => {
    if (!album || others.length === 0) return;
    setSaving(`Saving 0 of ${others.length}…`);
    try {
      const { saved, failed } = await saveToPhone(others, album.name, (done, total) =>
        setSaving(`Saving ${done} of ${total}…`),
      );
      await markSaved(album.id, saved);
      showToast(
        failed > 0 ? `Saved ${saved.length}; ${failed} could not be` : `Saved ${saved.length} to this phone`,
        { tone: failed > 0 ? undefined : 'success', icon: 'download-outline' },
      );
    } catch (err) {
      showError('Could not save them', err);
    } finally {
      setSaving(null);
    }
  };

  const toggleAutoSave = () => {
    if (!album || !user) return;
    if (autoSave) {
      void setAutoSaving(album.id, album.name, user.id, false).then(() => setAutoSave(false));
      showToast('New photos stay in the album only');
      return;
    }
    const turnOn = async (includeExisting: boolean) => {
      await setAutoSaving(album.id, album.name, user.id, true, includeExisting ? [] : others.map((asset) => asset.id));
      setAutoSave(true);
      showToast('New photos will save to this phone', { tone: 'success', icon: 'download-outline' });
      void runAutoSave();
    };
    if (others.length === 0) {
      void turnOn(false);
      return;
    }
    showAlert(
      'Save new photos to this phone?',
      `Photos people add to ${album.name} will save to your gallery by themselves, on Wi-Fi. The ${others.length} already here can come too.`,
      [
        { text: 'Only new ones', onPress: () => void turnOn(false) },
        { text: `Include the ${others.length}`, onPress: () => void turnOn(true) },
      ],
      { icon: 'download-outline' },
    );
  };

  // The phone photos of a mirrored album that backup has not sent yet: send
  // them now, so the album is complete before it is shared.
  const backUpPending = async () => {
    if (!mirror || mirror.pending.length === 0) return;
    const total = mirror.pending.length;
    try {
      setSaving(`Backing up 0 of ${total}…`);
      await backupNow(mirror.pending, (done) => setSaving(`Backing up ${done} of ${total}…`));
      await syncPhoneAlbums();
      showToast('All of the phone album is in Platen', { tone: 'success' });
    } catch (err) {
      showError('Could not back them all up', err);
      await syncPhoneAlbums().catch(() => 0);
    } finally {
      setSaving(null);
      await load();
    }
  };

  const confirmStopMirroring = () => {
    if (!album?.mirror) return;
    const sourceId = album.mirror.sourceId;
    showAlert(
      'Stop mirroring the phone album?',
      `${album.name} stays as it is, as an ordinary album. Photos added to or taken out of the phone album no longer change it.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Stop mirroring',
          onPress: async () => {
            try {
              await stopMirroring(sourceId);
              showToast('No longer mirrors the phone album');
              await load();
            } catch (err) {
              showError('Could not stop mirroring', err);
            }
          },
        },
      ],
      { icon: 'phone-portrait-outline' },
    );
  };

  const confirmDelete = () => {
    if (!album) return;
    showAlert(
      `Delete “${album.name}”?`,
      album.mirror
        ? 'The photos in it stay in your library, and on the phone. It will not be made again from the phone album. Anyone you shared it with loses access.'
        : 'The photos in it stay in your library. Anyone you shared it with loses access.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete album',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteAlbum(album.id);
              router.back();
              showToast('Album deleted', { tone: 'success' });
            } catch (err) {
              showError('Could not delete the album', err);
            }
          },
        },
      ],
      { icon: 'trash-outline', tone: 'danger' },
    );
  };

  const menu: MenuItem[] = album
    ? [
        ...(album.canEdit
          ? [
              {
                icon: 'chatbubble-ellipses-outline' as const,
                label: 'Invite people by text',
                onPress: () => void textInvite(album).catch((err) => showError('Could not make an invitation', err)),
              },
            ]
          : []),
        ...(shared ? [{ icon: 'people-outline' as const, label: 'People', onPress: () => setSheet('people') }] : []),
        ...(shared
          ? [
              {
                icon: (autoSave ? 'cloud-done-outline' : 'download-outline') as 'download-outline',
                label: autoSave ? 'Stop saving new photos to this phone' : 'Save new photos to this phone',
                onPress: toggleAutoSave,
              },
            ]
          : []),
        ...(others.length > 0
          ? [{ icon: 'images-outline' as const, label: `Save all ${others.length} to this phone`, onPress: () => void saveAll() }]
          : []),
        ...(owned
          ? [
              { icon: 'create-outline' as const, label: 'Rename', onPress: () => setSheet('rename') },
              ...(album.mirror && mirror?.thisPhone
                ? [
                    {
                      icon: 'phone-portrait-outline' as const,
                      label: 'Stop mirroring the phone album',
                      onPress: confirmStopMirroring,
                    },
                  ]
                : []),
              {
                icon: 'link-outline' as const,
                label: 'Share a public link',
                onPress: () => void shareAlbumLink(album.id, album.name).catch((err) => showError('Could not share the album', err)),
              },
              { icon: 'trash-outline' as const, label: 'Delete album', onPress: confirmDelete, destructive: true },
            ]
          : []),
      ]
    : [];

  const people = album ? [{ id: album.ownerId, name: album.ownerName }, ...album.sharedWith] : [];

  return (
    <View style={styles.root}>
      <Stack.Screen
        options={{
          title: album?.name ?? 'Album',
          headerRight: album
            ? () => (
                <View style={styles.headerActions}>
                  {shared && (
                    <PressableScale onPress={() => setSheet('people')} hitSlop={8} accessibilityLabel="People in this album">
                      <AvatarStack people={people} size={24} max={3} />
                    </PressableScale>
                  )}
                  <PressableScale
                    onPress={() => setSheet('menu')}
                    hitSlop={12}
                    style={styles.headerButton}
                    accessibilityLabel="Album options"
                  >
                    <Ionicons name="ellipsis-horizontal" size={22} color={palette.textPrimary} />
                  </PressableScale>
                </View>
              )
            : undefined,
        }}
      />
      {error && <Text style={styles.error}>{error}</Text>}
      {saving && <Text style={styles.saving}>{saving}</Text>}

      {shared && (
        <View style={styles.segments} accessibilityRole="tablist">
          {(['photos', 'activity'] as const).map((key) => (
            <PressableScale
              key={key}
              style={[styles.segment, view === key && styles.segmentActive]}
              onPress={() => setView(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === key }}
            >
              <Ionicons
                name={key === 'photos' ? 'images-outline' : 'chatbubbles-outline'}
                size={16}
                color={view === key ? palette.textPrimary : palette.textSecondary}
              />
              <Text style={[styles.segmentText, view === key && styles.segmentTextActive]}>
                {key === 'photos' ? 'Photos' : 'Activity'}
              </Text>
            </PressableScale>
          ))}
        </View>
      )}

      {shared && view === 'activity' && album ? (
        <AlbumActivity
          album={album}
          assets={assets}
          onOpenPhoto={openPhoto}
          onAddPhotos={album.canEdit ? addPhotos : undefined}
          bottomInset={insets.bottom}
        />
      ) : (
        <PhotoGrid
          assets={assets}
          loading={loading}
          onRefresh={load}
          album={gridAlbum}
          viewerAlbum={viewerAlbum}
          header={
            album ? (
              <View>
              <View style={styles.subheader}>
                <Text style={styles.subtitle}>
                  {album.assetCount} {album.assetCount === 1 ? 'item' : 'items'}
                  {shared && !owned ? ` · ${album.ownerName}’s album` : ''}
                  {autoSave ? ' · saving to this phone' : ''}
                </Text>
                {album.canEdit && (
                  <PressableScale style={styles.addButton} onPress={addPhotos}>
                    <Ionicons name="add" size={16} color={palette.accent} />
                    <Text style={styles.addText}>Add photos</Text>
                  </PressableScale>
                )}
              </View>
              {owned && album.mirror && (
                <View style={styles.mirrorNote}>
                  <Ionicons name="phone-portrait-outline" size={14} color={palette.textTertiary} />
                  <Text style={styles.mirrorText}>
                    {mirror?.thisPhone
                      ? `Mirrors “${mirror.phoneTitle ?? album.name}” on this phone`
                      : 'Mirrors an album on another of your phones'}
                    {shared ? '' : ' · private until you share it'}
                    {mirror && mirror.pending.length > 0
                      ? ` · ${mirror.pending.length} ${mirror.pending.length === 1 ? 'photo' : 'photos'} not backed up yet`
                      : ''}
                  </Text>
                  {mirror && mirror.pending.length > 0 && !saving && (
                    <PressableScale style={styles.addButton} onPress={() => void backUpPending()}>
                      <Ionicons name="cloud-upload-outline" size={16} color={palette.accent} />
                      <Text style={styles.addText}>Back up now</Text>
                    </PressableScale>
                  )}
                </View>
              )}
              </View>
            ) : null
          }
          empty={
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>This album is empty</Text>
              <Text style={styles.emptyBody}>
                {album?.canEdit
                  ? 'Tap Add photos, or select photos anywhere in the app and choose Add to album.'
                  : 'Photos people add will show here.'}
              </Text>
            </View>
          }
        />
      )}

      {sheet === 'menu' && album && (
        <MenuSheet
          title={album.name}
          onClose={() => setSheet((current) => (current === 'menu' ? null : current))}
          items={menu}
        />
      )}

      {sheet === 'people' && album && (
        <AlbumPeopleSheet
          album={album}
          onClose={() => setSheet((current) => (current === 'people' ? null : current))}
          onChanged={() => void load()}
          onLeft={() => router.back()}
        />
      )}

      {sheet === 'rename' && album && (
        <PromptSheet
          title="Rename album"
          initial={album.name}
          placeholder="Album name"
          confirmLabel="Save"
          errorTitle="Could not rename the album"
          onSubmit={async (name) => {
            const renamed = await api.renameAlbum(album.id, name);
            setAlbum((current) => (current ? { ...current, name: renamed.name } : renamed));
            showToast('Renamed', { tone: 'success' });
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    headerButton: { padding: spacing.xs },
    segments: {
      flexDirection: 'row',
      gap: spacing.xs,
      marginHorizontal: spacing.md,
      marginBottom: spacing.sm,
      padding: 3,
      borderRadius: radius.full,
      backgroundColor: p.surfaceRaised,
    },
    segment: {
      flex: 1,
      flexDirection: 'row',
      gap: 6,
      height: 34,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
    },
    segmentActive: { backgroundColor: p.surfaceHover },
    segmentText: { fontSize: fontSize.sm, color: p.textSecondary, fontWeight: '500' },
    segmentTextActive: { color: p.textPrimary, fontWeight: '600' },
    subheader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    subtitle: { flex: 1, fontSize: fontSize.sm, color: p.textTertiary },
    mirrorNote: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    mirrorText: { flex: 1, fontSize: fontSize.xs, color: p.textTertiary, lineHeight: 17 },
    addButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      height: 32,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      backgroundColor: p.accentMuted,
    },
    addText: { color: p.accent, fontWeight: '600', fontSize: fontSize.sm },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center' },
    saving: { marginHorizontal: spacing.md, marginBottom: spacing.sm, fontSize: fontSize.sm, color: p.accent },
    error: {
      margin: spacing.md,
      padding: spacing.md,
      borderRadius: 10,
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
