import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { api } from '../../src/lib/api';
import { getGalleryLinks, syncLedgerFromServer, type GalleryLinks } from '../../src/lib/backup';
import { onGalleryChange } from '../../src/lib/galleryChanges';
import { mergeGallery, type LocalItem } from '../../src/lib/gallery';
import { applyPhotoFilter, PHOTO_FILTERS, type PhotoFilter } from '../../src/lib/photoFilters';
import type { DayCount } from '../../src/lib/gridRows';
import { canReadLibrary, loadSavedTimeline, readLocalLibrary, saveTimeline } from '../../src/lib/localLibrary';
import { useSession } from '../../src/lib/session';
import { announceStacksChanged, onStacksChanged, useStacking } from '../../src/lib/stacking';
import type { Stack } from '../../src/lib/stackPlan';
import { warmThumbnails } from '../../src/lib/thumbnailCache';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { Asset } from '../../src/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountButton } from '../../src/components/AccountButton';
import { useTabBarSpace } from '../../src/components/GlassTabBar';
import { TabPage } from '../../src/components/TabPage';
import { ScreenTitle } from '../../src/components/ScreenTitle';
import { PressableScale } from '../../src/components/PressableScale';
import { UploadsElsewhere } from '../../src/components/UploadsElsewhere';

/**
 * Photos: the server's timeline and the phone's own photos, as one gallery.
 * See src/lib/gallery.ts for how the two are combined.
 */
/** Pages loaded behind the first: the most the server sends at once. */
const BACKGROUND_PAGE = 500;
/** How many arrive before the list is updated with them. */
const BACKGROUND_FLUSH = 3000;

export default function TimelineScreen() {
  const tabBarSpace = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const { palette, user, serverUrl } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  // A saved timeline belongs to one account on one server.
  const scope = `${serverUrl ?? ''}|${user?.id ?? ''}`;

  const [server, setServer] = useState<Asset[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [local, setLocal] = useState<LocalItem[]>([]);
  // How many photos each day holds, so the grid is its full height while the
  // rest of the timeline loads behind the first page.
  const [days, setDays] = useState<DayCount[] | null>(null);
  const [links, setLinks] = useState<GalleryLinks>({
    links: {},
    backedUp: new Set(),
    locked: new Set(),
  });

  // --- the server's photos ----------------------------------------------------
  // The first page shows straight away; the rest load behind it, a big page at
  // a time, until the whole timeline is here. Until then the scrollbar only
  // reaches what has loaded, and phone photos older than that wait for their
  // place (see gallery.ts), which is what hid photos that were on the phone.
  const filling = useRef<{ cancelled: boolean } | null>(null);

  const fillRest = useCallback(async (from: string) => {
    if (filling.current) filling.current.cancelled = true;
    const run = { cancelled: false };
    filling.current = run;
    let next: string | null = from;
    // Handed to the list a few thousand at a time: every hand-over re-lays the
    // whole grid, and doing that every 500 photos made scrolling stutter while
    // a big library filled in.
    let pending: Asset[] = [];
    const flush = () => {
      if (pending.length === 0 || run.cancelled) return;
      const batch = pending;
      pending = [];
      setServer((previous) => [...previous, ...batch]);
    };
    try {
      while (next && !run.cancelled) {
        const page = await api.timeline(next, BACKGROUND_PAGE);
        if (run.cancelled) return;
        pending.push(...page.items);
        next = page.nextCursor;
        if (pending.length >= BACKGROUND_FLUSH || !next) {
          flush();
          setCursor(next);
        }
      }
    } catch {
      flush();
      // Scrolling to the end still loads the rest, a page at a time, from here.
      if (!run.cancelled) setCursor(next);
    } finally {
      if (filling.current === run) filling.current = null;
    }
  }, []);

  const load = useCallback(
    async (reset: boolean, from?: string | null) => {
      try {
        setError(null);
        if (reset && filling.current) filling.current.cancelled = true;
        const page = await api.timeline(reset ? undefined : (from ?? undefined));
        setOnline(true);
        if (reset) void api.timelineBuckets().then(setDays, () => setDays(null));
        setServer((previous) => (reset ? page.items : [...previous, ...page.items]));
        setCursor(page.nextCursor);
        if (reset && page.nextCursor) void fillRest(page.nextCursor);
      } catch (err) {
        if (!reset) {
          setError(err instanceof Error ? err.message : 'Could not load more photos.');
          return;
        }
        // Unreachable: browse what the phone has, and the server photos seen
        // last time, until it is back.
        setOnline(false);
        setServer(await loadSavedTimeline(scope));
        setCursor(null);
      }
    },
    [scope, fillRest],
  );

  useEffect(
    () => () => {
      if (filling.current) filling.current.cancelled = true;
    },
    [],
  );

  // Once the whole timeline is here, its thumbnails are fetched onto the
  // phone in the background (on Wi-Fi), so scrolling anywhere draws from disk.
  useEffect(() => {
    if (!online || cursor !== null || server.length === 0) return;
    const timer = setTimeout(() => warmThumbnails(server), 3000);
    return () => clearTimeout(timer);
  }, [online, cursor, server]);

  // Keep a copy of what was loaded, for next time the server cannot be reached.
  // Not on every page while the timeline fills: once it has settled.
  useEffect(() => {
    if (!online || server.length === 0) return;
    const timer = setTimeout(() => void saveTimeline(scope, server), 2000);
    return () => clearTimeout(timer);
  }, [online, server, scope]);

  // --- the phone's photos -----------------------------------------------------
  const readRun = useRef<{ cancelled: boolean } | null>(null);
  const haveFullLibrary = useRef(false);
  const readPhone = useCallback(async (ask: boolean) => {
    setLinks(await getGalleryLinks());
    if (!(await canReadLibrary(ask))) return;

    if (readRun.current) readRun.current.cancelled = true;
    const run = { cancelled: false };
    readRun.current = run;
    try {
      // The first read shows photos as they come; a re-read swaps in the new
      // list once complete, so older photos do not blink out meanwhile.
      const all = await readLocalLibrary((soFar) => {
        if (haveFullLibrary.current) return;
        setLocal(soFar);
        // The phone's newest photos are enough to stop the spinner.
        setLoading(false);
      }, run);
      if (!run.cancelled) {
        setLocal(all);
        haveFullLibrary.current = true;
      }
    } catch {
      // A library that cannot be read leaves the server's photos.
    }
  }, []);

  useEffect(() => {
    void load(true).finally(() => setLoading(false));
    void readPhone(true);
    // Which server photo each backed-up phone photo became.
    void syncLedgerFromServer().then(() => getGalleryLinks().then(setLinks));
    return () => {
      if (readRun.current) readRun.current.cancelled = true;
    };
  }, [load, readPhone]);

  // Back in the app: there may be new photos, and a backup run may have sent some.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void readPhone(false);
    });
    return () => subscription.remove();
  }, [readPhone]);

  // Photos taken, deleted or moved to the trash, here or in another app.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = MediaLibrary.addListener(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void readPhone(false), 800);
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [readPhone]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    announceStacksChanged();
    await Promise.all([load(true), readPhone(false), syncLedgerFromServer()]);
    setLinks(await getGalleryLinks());
    setRefreshing(false);
  }, [load, readPhone]);

  // Photos have gone behind a password, or come out from behind one.
  useEffect(
    () =>
      onGalleryChange((change) => {
        if (!change.locks) return;
        void getGalleryLinks().then(setLinks);
        void load(true);
      }),
    [load],
  );

  const onEndReached = useCallback(async () => {
    // The background fill is already on its way there.
    if (!cursor || loadingMore || filling.current) return;
    setLoadingMore(true);
    await load(false, cursor);
    setLoadingMore(false);
  }, [cursor, loadingMore, load]);

  const assets = useMemo(
    () =>
      mergeGallery({
        server,
        serverComplete: cursor === null,
        online,
        local,
        links: links.links,
        backedUp: links.backedUp,
        locked: links.locked,
      }),
    [server, cursor, online, local, links],
  );

  // The chips above the grid narrow what is loaded, so switching is instant.
  // Lookalikes shown as one photo each, when stacking is on (Settings).
  const stacking = useStacking();
  const [stacks, setStacks] = useState<Stack[] | null>(null);
  const loadStacks = useCallback(() => {
    if (!stacking || !online) {
      setStacks(null);
      return;
    }
    api.stacks().then(
      (response) => setStacks(response.available ? response.stacks : null),
      () => {},
    );
  }, [stacking, online]);
  useEffect(() => {
    loadStacks();
    return onStacksChanged(loadStacks);
  }, [loadStacks]);

  const [filter, setFilter] = useState<PhotoFilter>('all');
  const shown = useMemo(() => applyPhotoFilter(assets, filter), [assets, filter]);
  const filterInfo = PHOTO_FILTERS.find((item) => item.key === filter)!;
  // Everything above the photos scrolls away with them.
  const header = useMemo(
    () => (
      <>
        <ScreenTitle title="Photos">
          <AccountButton />
        </ScreenTitle>
        {!online && (
          <Text style={styles.notice}>
            Can’t reach your server. Showing the photos on this phone, and the ones seen before.
          </Text>
        )}
        {error && <Text style={styles.error}>{error}</Text>}
        <UploadsElsewhere />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          accessibilityRole="tablist"
        >
          {PHOTO_FILTERS.map((item) => {
            const active = item.key === filter;
            return (
              <PressableScale
                key={item.key}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setFilter(item.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{item.label}</Text>
              </PressableScale>
            );
          })}
        </ScrollView>
      </>
    ),
    [filter, styles, online, error],
  );

  return (
    <TabPage index={0}>
      <PhotoGrid
        bottomSpace={tabBarSpace}
        topSpace={insets.top}
        preferPhoneFiles={!online}
        assets={shown}
        // Only for the whole timeline while it fills; a filter shows part of it.
        expectedDays={filter === 'all' && cursor !== null ? days : null}
        stacks={filter === 'all' ? stacks : null}
        loading={loading}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onEndReached={onEndReached}
        loadingMore={loadingMore}
        header={header}
        empty={
          filter === 'all' ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No photos yet</Text>
              <Text style={styles.emptyBody}>
                Photos on this phone show here. Tap your picture at the top to turn on Backup and copy them to your
                server.
              </Text>
            </View>
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyBody}>{filterInfo.empty}</Text>
            </View>
          )
        }
      />
    </TabPage>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    chips: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.sm },
    chip: {
      paddingHorizontal: spacing.lg,
      height: 38,
      justifyContent: 'center',
      borderRadius: radius.full,
      backgroundColor: p.chip,
      borderWidth: 1,
      borderColor: p.borderSubtle,
    },
    chipActive: { backgroundColor: p.selected, borderColor: p.glassEdge },
    chipText: { fontSize: fontSize.sm, color: p.textSecondary, fontWeight: '500' },
    chipTextActive: { color: p.textPrimary },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: {
      fontSize: fontSize.sm,
      color: p.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
    },
    notice: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: p.chip,
      color: p.textSecondary,
      fontSize: fontSize.sm,
    },
    error: {
      marginHorizontal: spacing.lg,
      marginBottom: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: p.dangerMuted,
      color: p.danger,
      fontSize: fontSize.sm,
    },
  });
