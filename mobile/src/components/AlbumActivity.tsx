import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, {
  cancelAnimation,
  FadeInDown,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import {
  buildFeed,
  isOnlyEmoji,
  joinNames,
  nameOf,
  whatWasAdded,
  type FeedRow,
} from '../lib/activityFeed';
import { api } from '../lib/api';
import { showAlert, showError } from '../lib/dialog';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { mediaSource, type MediaAuth } from '../lib/mediaSource';
import { easeInOut } from '../lib/motion';
import { haptic } from '../lib/nativeMedia';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { thumbhashSource } from '../lib/thumbhash';
import { timeAgo } from '../lib/timeAgo';
import { imageCache } from '../lib/unlocks';
import type { Album, AlbumActivity as Entry, Asset } from '../types';
import { Avatar, AvatarStack } from './Avatar';
import { PressableScale } from './PressableScale';

/** One-tap things to say, in the box until something is written. */
const QUICK = ['❤️', '😂', '👏'];
/** Photos shown of one post; the last says how many more there are. */
const SHOWN = 3;
const TILE = 82;
const AVATAR = 38;
/** As the feed opens, this many come up one after another. */
const RISING = 7;

/**
 * What happened in a shared album, newest first: the photos people
 * added, with what they said with them, what they said since, and who joined.
 *
 * Each has who did it at the left, and beside them the photos, small, and what
 * they said in a bubble: no boxes, no rules, only space between one thing and
 * the next. The box to say something is at the top, where the new things are,
 * and where no keyboard covers it.
 *
 * web/src/components/AlbumActivity.tsx shows the same things on the website.
 */
export function AlbumActivity({
  album,
  assets,
  onOpenPhoto,
  onAddPhotos,
  bottomInset,
  topSpace,
  scroll,
}: {
  album: Album;
  /** The album's photos, to show the one a comment is about. */
  assets: Asset[];
  onOpenPhoto: (assetId: string, options?: { comments?: boolean }) => void;
  /** Offered when you can add photos. */
  onAddPhotos?: () => void;
  bottomInset: number;
  /** Left clear at the top, for the album's cover and name, which lie over it. */
  topSpace: number;
  /** Told how far it is scrolled, so they can move with it. */
  scroll: SharedValue<number>;
}) {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const auth = useMediaAuth();
  const byId = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);

  const [items, setItems] = useState<Entry[] | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Each says how long ago it was, so the days need no headings.
  const rows = useMemo(() => buildFeed(items ?? []).filter((row) => row.type !== 'day'), [items]);
  const risen = useRef(false);
  useEffect(() => {
    if (!items) return;
    const timer = setTimeout(() => (risen.current = true), 900);
    return () => clearTimeout(timer);
  }, [items]);

  const load = useCallback(async () => {
    try {
      const page = await api.albumActivity(album.id);
      setItems(page.items);
      setBefore(page.nextBefore);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [album.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const older = useCallback(async () => {
    if (!before || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.albumActivity(album.id, before);
      setItems((current) => [...(current ?? []), ...page.items]);
      setBefore(page.nextBefore);
    } catch {
      // Scrolling on tries again.
    } finally {
      setLoadingMore(false);
    }
  }, [album.id, before, loadingMore]);

  const say = useCallback(
    async (body: string) => {
      const comment = await api.comment(album.id, body);
      haptic('tick');
      setItems((current) => [
        {
          id: comment.id,
          kind: 'comment',
          user: comment.user,
          body: comment.body,
          assetId: null,
          assets: [],
          assetCount: 0,
          createdAt: comment.createdAt,
        },
        ...(current ?? []),
      ]);
    },
    [album.id],
  );

  const removeComment = useCallback(
    (id: string, body: string) => {
      showAlert('Delete this comment?', body, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteComment(album.id, id);
              setItems((current) => (current ?? []).filter((item) => item.id !== id));
            } catch (err) {
              showError('Could not delete it', err);
            }
          },
        },
      ]);
    },
    [album.id],
  );

  const renderItem = ({ item, index }: { item: FeedRow; index: number }) => {
    if (item.type === 'day') return null;
    const entering =
      !risen.current && index < RISING ? FadeInDown.delay(index * 70).duration(420) : undefined;
    const at = <Text style={styles.time}>{'  '}{timeAgo(item.createdAt)}</Text>;

    if (item.type === 'joined') {
      const people = item.users.flatMap((one) => (one ? [one] : []));
      return (
        <Reanimated.View entering={entering} style={[styles.entry, styles.entryLine]}>
          {people.length > 1 ? (
            <AvatarStack people={people} size={AVATAR - 6} max={3} ring={palette.surfaceBase} />
          ) : (
            <Avatar name={people[0]?.name} id={people[0]?.id} size={AVATAR} />
          )}
          <Text style={[styles.did, styles.body]}>
            <Text style={styles.name}>{joinNames(item.users.map((one) => nameOf(one, user?.id)))}</Text> joined{at}
          </Text>
        </Reanimated.View>
      );
    }

    if (item.type === 'comment') {
      const about = item.assetId ? byId.get(item.assetId) : undefined;
      const canDelete = item.user?.id === user?.id || album.ownerId === user?.id;
      return (
        <Reanimated.View entering={entering}>
          <PressableScale
            scaleTo={0.99}
            style={styles.entry}
            onPress={about ? () => onOpenPhoto(about.id, { comments: true }) : undefined}
            onLongPress={canDelete ? () => removeComment(item.id, item.body) : undefined}
            accessibilityHint={about ? 'Opens the photo' : undefined}
          >
            <Avatar name={item.user?.name} id={item.user?.id} size={AVATAR} />
            <View style={styles.body}>
              <Text style={styles.did}>
                <Text style={styles.name}>{nameOf(item.user, user?.id)}</Text> commented{at}
              </Text>
              <View style={styles.pics}>
                {about && <Tile asset={about} auth={auth} styles={styles} />}
                <Said text={item.body} styles={styles} />
              </View>
            </View>
          </PressableScale>
        </Reanimated.View>
      );
    }

    const shown = item.assets.slice(0, SHOWN);
    const extra = item.count - shown.length;
    // Beside one photo there is room for what was said with it; past that it goes under them.
    const beside = shown.length === 1;
    return (
      <Reanimated.View entering={entering} style={styles.entry}>
        <Avatar name={item.user?.name} id={item.user?.id} size={AVATAR} />
        <View style={styles.body}>
          <Text style={styles.did}>
            <Text style={styles.name}>{nameOf(item.user, user?.id)}</Text> added {whatWasAdded(item.assets, item.count)}
            {at}
          </Text>
          <View style={styles.pics}>
            {shown.map((asset, place) => (
              <PressableScale
                key={asset.id}
                scaleTo={0.94}
                onPress={() => onOpenPhoto(asset.id)}
                accessibilityRole="imagebutton"
                accessibilityLabel={
                  extra > 0 && place === shown.length - 1
                    ? `Photo, and ${extra} more`
                    : asset.type === 'video'
                      ? 'Video'
                      : 'Photo'
                }
              >
                <Tile asset={asset} auth={auth} styles={styles} extra={place === shown.length - 1 ? extra : 0} />
              </PressableScale>
            ))}
            {item.caption && beside ? <Said text={item.caption} styles={styles} /> : null}
          </View>
          {item.caption && !beside ? (
            <View style={styles.under}>
              <Said text={item.caption} styles={styles} />
            </View>
          ) : null}
        </View>
      </Reanimated.View>
    );
  };

  const onScroll = useAnimatedScrollHandler((event) => {
    scroll.value = event.contentOffset.y;
  });

  return (
    <Reanimated.FlatList
      onScroll={onScroll}
      scrollEventThrottle={16}
      data={rows}
      keyExtractor={(item) => item.id}
      renderItem={renderItem}
      contentContainerStyle={[styles.list, { paddingBottom: bottomInset + spacing.xxl }]}
      onEndReached={older}
      onEndReachedThreshold={0.6}
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
      ListHeaderComponent={
        <>
          <View style={{ height: topSpace }} />
          <View style={styles.composerRow}>
            <Composer onSend={say} onAddPhotos={onAddPhotos} />
          </View>
        </>
      }
      ListFooterComponent={
        loadingMore ? <ActivityIndicator style={styles.loadingMore} color={palette.textTertiary} /> : null
      }
      ListEmptyComponent={
        failed ? (
          <Message
            icon="cloud-offline-outline"
            title="Could not load the activity"
            body="Check the connection to your server."
            action="Try again"
            onAction={() => {
              setFailed(false);
              void load();
            }}
          />
        ) : items === null ? (
          <Loading />
        ) : (
          <Message
            icon="images-outline"
            title="Nothing here yet"
            body="The photos people add, and what they say about them, show up here."
            action={onAddPhotos ? 'Add photos' : undefined}
            onAction={onAddPhotos}
          />
        )
      }
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
    />
  );
}

type Styles = ReturnType<typeof makeStyles>;

/** One photo, small and square. */
function Tile({ asset, auth, styles, extra = 0 }: { asset: Asset; auth: MediaAuth | null; styles: Styles; extra?: number }) {
  return (
    <View style={styles.tile}>
      <Image
        source={mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt)}
        placeholder={thumbhashSource(asset.thumbhash)}
        placeholderContentFit="cover"
        onError={retryMediaAuth}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        transition={200}
        cachePolicy={imageCache()}
      />
      {extra > 0 ? (
        <View style={styles.more}>
          <Text style={styles.moreText}>+{extra}</Text>
        </View>
      ) : asset.type === 'video' ? (
        <View style={styles.play}>
          <Ionicons name="play" size={11} color="#fff" />
        </View>
      ) : null}
    </View>
  );
}

/** What someone said, in a bubble; nothing but emoji, large and on its own. */
function Said({ text, styles }: { text: string; styles: Styles }) {
  if (isOnlyEmoji(text)) return <Text style={styles.bigEmoji}>{text}</Text>;
  return (
    <View style={styles.bubble}>
      <Text style={styles.bubbleText}>{text}</Text>
    </View>
  );
}

/** One line at the top of the feed: add photos, say something, or tap an emoji. */
function Composer({ onSend, onAddPhotos }: { onSend: (text: string) => Promise<void>; onAddPhotos?: () => void }) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const written = draft.trim().length > 0;

  const send = async (text: string) => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await onSend(body);
      setDraft('');
    } catch (err) {
      showError('Could not send that', err);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {onAddPhotos && (
        <PressableScale style={styles.addPhotos} onPress={onAddPhotos} accessibilityLabel="Add photos">
          <Ionicons name="add" size={24} color={palette.accentText} />
        </PressableScale>
      )}
      <View style={styles.box}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Say something…"
          placeholderTextColor={palette.textTertiary}
          style={styles.input}
          multiline
          maxLength={2000}
          accessibilityLabel="Say something to everyone in this album"
        />
        {written || sending ? (
          <PressableScale
            style={[styles.send, sending && styles.sendOff]}
            onPress={() => void send(draft)}
            disabled={sending}
            hitSlop={6}
            accessibilityLabel="Send"
          >
            {sending ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Ionicons name="arrow-up" size={19} color="#fff" />
            )}
          </PressableScale>
        ) : (
          QUICK.map((emoji) => (
            <PressableScale
              key={emoji}
              scaleTo={0.85}
              style={styles.quick}
              onPress={() => void send(emoji)}
              accessibilityLabel={`Say ${emoji}`}
            >
              <Text style={styles.quickText}>{emoji}</Text>
            </PressableScale>
          ))
        )}
      </View>
    </>
  );
}

/** Nothing to show, and what to do about it. */
function Message({
  icon,
  title,
  body,
  action,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return (
    <View style={styles.message}>
      <View style={styles.messageIcon}>
        <Ionicons name={icon} size={26} color={palette.textSecondary} />
      </View>
      <Text style={styles.messageTitle}>{title}</Text>
      <Text style={styles.messageBody}>{body}</Text>
      {action && onAction && (
        <PressableScale style={styles.messageButton} onPress={onAction}>
          <Text style={styles.messageButtonText}>{action}</Text>
        </PressableScale>
      )}
    </View>
  );
}

/** The shape of what is coming, breathing slowly while it loads. */
function Loading() {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const still = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (still) return;
    pulse.value = withRepeat(withTiming(0.45, { duration: 900, easing: easeInOut }), -1, true);
    return () => cancelAnimation(pulse);
  }, [still, pulse]);
  return (
    <View accessibilityLabel="Loading the activity" accessibilityRole="progressbar">
      <LoadingPost styles={styles} pulse={pulse} photos={3} />
      <LoadingPost styles={styles} pulse={pulse} photos={1} />
      <LoadingPost styles={styles} pulse={pulse} photos={2} />
    </View>
  );
}

function LoadingPost({ styles, pulse, photos }: { styles: Styles; pulse: SharedValue<number>; photos: number }) {
  const breathing = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Reanimated.View style={[styles.entry, breathing]}>
      <View style={[styles.bone, styles.boneAvatar]} />
      <View style={styles.body}>
        <View style={[styles.bone, styles.boneLine]} />
        <View style={styles.pics}>
          {Array.from({ length: photos }, (_, at) => (
            <View key={at} style={styles.tile} />
          ))}
        </View>
      </View>
    </Reanimated.View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    list: { paddingHorizontal: 20, flexGrow: 1 },
    entry: { flexDirection: 'row', gap: 12, marginBottom: 22 },
    entryLine: { alignItems: 'center' },
    body: { flex: 1, minWidth: 0 },
    did: { fontSize: 14, lineHeight: 20, color: p.textSoft },
    name: { fontWeight: '600', color: p.textPrimary },
    time: { fontSize: 12, color: p.textTertiary },
    pics: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 9 },
    under: { flexDirection: 'row', marginTop: 6 },
    tile: { width: TILE, height: TILE, borderRadius: 16, overflow: 'hidden', backgroundColor: p.surfaceHover },
    bubble: {
      flexShrink: 1,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 18,
      borderBottomLeftRadius: 6,
      backgroundColor: p.bubble,
    },
    bubbleText: { fontSize: 15, lineHeight: 21, color: p.textPrimary },
    bigEmoji: { flexShrink: 1, fontSize: 34, lineHeight: 42 },
    play: {
      position: 'absolute',
      left: 6,
      bottom: 6,
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.45)',
    },
    more: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.42)',
    },
    moreText: { color: '#fff', fontSize: 19, fontWeight: '600', letterSpacing: -0.3 },

    composerRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.sm,
      paddingTop: spacing.xs,
      paddingBottom: 20,
    },
    addPhotos: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.chipOnGlass,
    },
    box: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
      minHeight: 52,
      paddingRight: 3,
      paddingVertical: 3,
      borderRadius: 26,
      backgroundColor: p.surfaceHover,
      borderWidth: 1,
      borderColor: p.glassEdge,
    },
    input: {
      flex: 1,
      maxHeight: 120,
      paddingLeft: spacing.lg,
      paddingRight: spacing.sm,
      paddingTop: 12,
      paddingBottom: 12,
      fontSize: fontSize.md,
      lineHeight: 20,
      color: p.textPrimary,
    },
    quick: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
    quickText: { fontSize: 19 },
    send: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentStrong,
    },
    sendOff: { opacity: 0.5 },
    loadingMore: { paddingVertical: spacing.lg },

    message: { alignItems: 'center', paddingTop: 72, paddingHorizontal: spacing.xl, gap: spacing.sm },
    messageIcon: {
      width: 60,
      height: 60,
      marginBottom: spacing.sm,
      borderRadius: 30,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceHover,
    },
    messageTitle: { fontSize: fontSize.lg, fontWeight: '600', letterSpacing: -0.2, color: p.textPrimary },
    messageBody: {
      maxWidth: 280,
      fontSize: fontSize.sm,
      lineHeight: 20,
      textAlign: 'center',
      color: p.textSecondary,
    },
    messageButton: {
      height: 44,
      marginTop: spacing.md,
      paddingHorizontal: spacing.xl,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentMuted,
    },
    messageButtonText: { fontSize: fontSize.md, fontWeight: '600', color: p.accent },

    bone: { backgroundColor: p.surfaceHover },
    boneAvatar: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2 },
    boneLine: { width: 150, height: 12, marginVertical: 4, borderRadius: 6 },
  });
