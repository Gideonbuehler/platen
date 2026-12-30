import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Reanimated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlbumActivity } from '../../src/components/AlbumActivity';
import { AlbumHero, GrowingCover, HERO_HEIGHT, HERO_LIFT } from '../../src/components/AlbumHero';
import { AlbumLockSheet } from '../../src/components/AlbumLockSheet';
import { LockPrompt } from '../../src/components/LockPrompt';
import { AlbumPeopleSheet } from '../../src/components/AlbumPeopleSheet';
import { AvatarStack } from '../../src/components/Avatar';
import { GlassButton, GlassSegments } from '../../src/components/GlassControls';
import { MenuSheet, type MenuItem } from '../../src/components/MenuSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { PromptSheet } from '../../src/components/PromptSheet';
import { joinNames, nameOf } from '../../src/lib/activityFeed';
import { takeAlbumOpening } from '../../src/lib/albumOpening';
import { useUnlocked } from '../../src/lib/useUnlocked';
import { api, ApiError } from '../../src/lib/api';
import { mirrorDetails, stopMirroring, syncPhoneAlbums } from '../../src/lib/albumMirror';
import { announceChange } from '../../src/lib/galleryChanges';
import { backupNow, syncLedgerFromServer } from '../../src/lib/backup';
import { showAlert, showError, showToast } from '../../src/lib/dialog';
import { isShared, textInvite } from '../../src/lib/invite';
import { easeOut } from '../../src/lib/motion';
import { useSession } from '../../src/lib/session';
import { shareAlbumLink } from '../../src/lib/shareLink';
import { isAutoSaving, markSaved, runAutoSave, saveToPhone, setAutoSaving } from '../../src/lib/sharedSave';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import { setViewerAlbum, setViewerAssets, type ViewerAlbum } from '../../src/lib/viewer';
import { setTileLocator, setTileOpener } from '../../src/lib/zoomTransition';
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

  // Opened from its cover on Albums, which grows into place here.
  const [opening] = useState(() => takeAlbumOpening(id));
  const reduceMotion = useReducedMotion();
  const [grown, setGrown] = useState(!opening || reduceMotion);
  const root = useRef<View>(null);
  // This page's corner by the same measure as the cover's place.
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);

  const [album, setAlbum] = useState<Album | null>(opening?.album ?? null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'menu' | 'rename' | 'people' | 'lock' | 'forgot' | 'delete' | null>(null);
  const [view, setView] = useState<'photos' | 'activity'>(tab === 'activity' ? 'activity' : 'photos');
  const [autoSave, setAutoSave] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  /** Set when the album mirrors an album on this phone. */
  const [mirror, setMirror] = useState<Awaited<ReturnType<typeof mirrorDetails>>>(null);

  const navigation = useNavigation();
  const unlocked = useUnlocked(id);
  const closed = album?.locked === true && !unlocked;
  // Locked again while a photo was open over this: back to the password.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !unlocked && album?.locked) {
      setAssets([]);
      setSheet(null);
      if (!navigation.isFocused()) router.dismissTo(`/album/${id}`);
    }
    wasOpen.current = unlocked;
  }, [unlocked, album?.locked, navigation, router, id]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [detail, page] = await Promise.all([
        api.album(id),
        // Locked: only its name, until the password is given.
        api.albumAssets(id).catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 423) return { items: [] };
          throw err;
        }),
      ]);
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
  }, [load, id, unlocked]);

  const invited = useRef(false);
  useEffect(() => {
    if (invite && album?.canEdit && !album.locked && !invited.current) {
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
      // Not from the grid: there is no tile for the photo to go back into.
      setTileLocator(null);
      setTileOpener(null);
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
    if (album.locked) {
      setSheet('delete');
      return;
    }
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
              {
                icon: 'lock-closed-outline' as const,
                label: album.locked ? 'Remove the lock, or change your PIN' : 'Lock this album',
                onPress: () => setSheet('lock'),
              },
              // A locked album never shows its cover.
              ...(album.locked
                ? []
                : [
                    {
                      icon: (album.coverHidden ? 'eye-outline' : 'eye-off-outline') as 'eye-outline',
                      label: album.coverHidden ? 'Show the cover' : 'Hide the cover',
                      onPress: () =>
                        void api
                          .hideAlbumCover(album.id, !album.coverHidden)
                          .then(setAlbum)
                          .catch((err: unknown) => showError('Could not change the cover', err)),
                    },
                  ]),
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
              ...(album.locked
                ? []
                : [
                    {
                      icon: 'link-outline' as const,
                      label: 'Share a public link',
                      onPress: () =>
                        void shareAlbumLink(album.id, album.name).catch((err) => showError('Could not share the album', err)),
                    },
                  ]),
              { icon: 'trash-outline' as const, label: 'Delete album', onPress: confirmDelete, destructive: true },
            ]
          : []),
      ]
    : [];

  const people = album ? [{ id: album.ownerId, name: album.ownerName }, ...album.sharedWith] : [];

  const activity = shared && view === 'activity';
  const names = people.filter((person) => person.id !== user?.id).map((person) => nameOf(person, user?.id));
  const heroHeight = album?.coverAssetId ? HERO_HEIGHT : insets.top + 150;
  const lift = album?.coverAssetId ? HERO_LIFT : 0;

  // Both sides stay as they were left once looked at, one sliding out as the
  // other slides in. The cover and name are over both, so they stay put, and
  // move with whichever is showing.
  const [visited, setVisited] = useState({ photos: !activity, activity });
  if (!visited[activity ? 'activity' : 'photos']) setVisited({ photos: true, activity: true });
  const side = useSharedValue(activity ? 1 : 0);
  useEffect(() => {
    side.value = withTiming(activity ? 1 : 0, { duration: 340, easing: easeOut });
  }, [activity, side]);
  const photosScroll = useSharedValue(0);
  const activityScroll = useSharedValue(0);
  const [heroSpace, setHeroSpace] = useState(heroHeight + 90);
  const heroStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -(1 - side.value) * photosScroll.value - side.value * (lift + activityScroll.value) }],
  }));
  const photosStyle = useAnimatedStyle(() => ({
    opacity: 1 - side.value,
    transform: [{ translateX: -side.value * SLIDE }],
  }));
  const activityStyle = useAnimatedStyle(() => ({
    opacity: side.value,
    transform: [{ translateX: (1 - side.value) * SLIDE }],
  }));

  const hero = album ? (
    <AlbumHero album={album} height={heroHeight} coverHidden={!grown}>
      <PressableScale
        style={styles.about}
        onPress={shared ? () => setSheet('people') : undefined}
        accessibilityLabel={shared ? 'People in this album' : undefined}
      >
        {shared && <AvatarStack people={people} size={28} max={4} ring={palette.surfaceBase} />}
        <Text style={styles.subtitle}>
          {album.assetCount} {album.assetCount === 1 ? 'photo' : 'photos'}
          {shared && names.length > 0 ? ` with ${joinNames(names)}` : ''}
          {autoSave ? ' · saving to this phone' : ''}
        </Text>
      </PressableScale>
      {error && <Text style={styles.error}>{error}</Text>}
      {saving && <Text style={styles.saving}>{saving}</Text>}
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
              <Ionicons name="cloud-upload-outline" size={16} color={palette.accentText} />
              <Text style={styles.addText}>Back up now</Text>
            </PressableScale>
          )}
        </View>
      )}
      {shared && <GlassSegments options={VIEWS} value={view} onChange={setView} />}
    </AlbumHero>
  ) : null;

  if (album && closed) {
    return (
      <View style={styles.root}>
        <LockPrompt
          scope={album.id}
          title={album.name}
          hint={owned ? 'This album is locked.' : `${album.ownerName} locked this album. ${album.needsPin ? 'Choose a PIN of your own to open it.' : 'Open it with your own PIN.'}`}
          label={album.pinLength ? 'PIN' : 'Album password'}
          pinLength={album.pinLength}
          onChoose={album.needsPin ? () => setSheet('forgot') : undefined}
          open={(password) => api.unlockAlbum(album.id, password)}
        >
          {!album.needsPin && (
            <PressableScale style={styles.forgot} onPress={() => setSheet('forgot')}>
              <Text style={styles.addText}>Forgot the PIN?</Text>
            </PressableScale>
          )}
        </LockPrompt>
        <View style={[styles.buttons, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
          <GlassButton icon="chevron-back" label="Back" onPress={() => router.back()} />
        </View>
        {sheet === 'forgot' && (
          <AlbumLockSheet album={album} forgotten onChanged={() => void load()} onClose={() => setSheet(null)} />
        )}
      </View>
    );
  }

  const photosHeader = (
    <>
      <View style={{ height: album ? heroSpace : 0 }} />
      {album?.canEdit && (
        <PressableScale style={[styles.addButton, styles.addPhotos]} onPress={addPhotos}>
          <Ionicons name="add" size={18} color={palette.accentText} />
          <Text style={styles.addText}>Add photos</Text>
        </PressableScale>
      )}
    </>
  );

  return (
    <View
      style={styles.root}
      ref={root}
      collapsable={false}
      onLayout={() => {
        if (!grown && !origin) root.current?.measureInWindow((x, y) => setOrigin({ x, y }));
      }}
    >
      {visited.photos && (
        <Reanimated.View style={[StyleSheet.absoluteFill, photosStyle]} pointerEvents={activity ? 'none' : 'auto'}>
          <PhotoGrid
            assets={assets}
            loading={loading && !album}
            // Clear of the buttons over it.
            topSpace={insets.top + 60}
            onRefresh={load}
            album={gridAlbum}
            viewerAlbum={viewerAlbum}
            header={photosHeader}
            scroll={photosScroll}
            empty={
              loading ? (
                <ActivityIndicator style={styles.loading} color={palette.accentText} />
              ) : error && !album ? (
                <Text style={[styles.error, { marginTop: insets.top + 72 }]}>{error}</Text>
              ) : (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>This album is empty</Text>
                  <Text style={styles.emptyBody}>
                    {album?.canEdit
                      ? 'Tap Add photos, or select photos anywhere in the app and choose Add to album.'
                      : 'Photos people add will show here.'}
                  </Text>
                </View>
              )
            }
          />
        </Reanimated.View>
      )}
      {visited.activity && album && (
        <Reanimated.View style={[StyleSheet.absoluteFill, activityStyle]} pointerEvents={activity ? 'auto' : 'none'}>
          <AlbumActivity
            album={album}
            assets={assets}
            onOpenPhoto={openPhoto}
            onAddPhotos={album.canEdit ? addPhotos : undefined}
            bottomInset={insets.bottom}
            topSpace={heroSpace - lift}
            scroll={activityScroll}
          />
        </Reanimated.View>
      )}

      <Reanimated.View
        style={[styles.hero, heroStyle]}
        pointerEvents="box-none"
        onLayout={(event) => {
          if (album) setHeroSpace(Math.round(event.nativeEvent.layout.height));
        }}
      >
        {hero}
      </Reanimated.View>

      {!grown && opening && origin && (
        <GrowingCover
          album={opening.album}
          from={{ ...opening.from, x: opening.from.x - origin.x, y: opening.from.y - origin.y }}
          radius={opening.radius}
          height={heroHeight}
          onLanded={() => setGrown(true)}
        />
      )}

      <View style={[styles.buttons, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
        <GlassButton icon="chevron-back" label="Back" onPress={() => router.back()} />
        {album && (
          <View style={styles.buttonsRight} pointerEvents="box-none">
            {album.canEdit && (
              <GlassButton icon="person-add-outline" label="Share this album" onPress={() => setSheet('people')} />
            )}
            <GlassButton icon="ellipsis-horizontal" label="Album options" onPress={() => setSheet('menu')} />
          </View>
        )}
      </View>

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

      {sheet === 'lock' && album && (
        <AlbumLockSheet album={album} onChanged={() => void load()} onClose={() => setSheet(null)} />
      )}

      {sheet === 'delete' && album && (
        <PromptSheet
          title={`Delete “${album.name}”?`}
          message="Enter your PIN to delete it. The photos themselves are kept, and show in Photos again."
          placeholder={album.pinLength ? 'Your PIN' : 'Album password'}
          secret={album.pinLength ? 'pin' : 'password'}
          confirmLabel="Delete"
          errorTitle="Could not delete the album"
          onSubmit={async (pin) => {
            await api.deleteAlbum(album.id, pin);
            router.back();
            showToast('Album deleted', { tone: 'success' });
            // Which of the phone's photos are locked has changed.
            void syncLedgerFromServer()
              .catch(() => 0)
              .then(() => announceChange({ locks: true }));
          }}
          onClose={() => setSheet(null)}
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

const VIEWS = [
  { key: 'photos', label: 'Photos', icon: 'images-outline' },
  { key: 'activity', label: 'Activity', icon: 'chatbubbles-outline' },
] as const;

/** How far the photos and the activity slide as one takes the other's place. */
const SLIDE = 70;

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    hero: { position: 'absolute', left: 0, right: 0, top: 0 },
    addPhotos: { marginLeft: spacing.lg, marginBottom: spacing.lg },
    buttons: {
      position: 'absolute',
      left: spacing.md,
      right: spacing.md,
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    buttonsRight: { flexDirection: 'row', gap: spacing.sm },
    about: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    subtitle: { flex: 1, fontSize: fontSize.sm + 1, color: p.textSecondary },
    mirrorNote: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    mirrorText: { flex: 1, fontSize: fontSize.xs, color: p.textTertiary, lineHeight: 17 },
    addButton: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 6,
      height: 40,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      backgroundColor: p.chip,
    },
    forgot: { padding: spacing.sm },
    addText: { color: p.textPrimary, fontWeight: '600', fontSize: fontSize.sm },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center' },
    loading: { padding: spacing.xxl },
    saving: { fontSize: fontSize.sm, color: p.accentText },
    error: {
      padding: spacing.md,
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
