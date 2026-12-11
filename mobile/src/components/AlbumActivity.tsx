import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Reanimated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import {
  buildFeed,
  clockTime,
  dayLabel,
  isOnlyEmoji,
  joinNames,
  MOSAIC_MAX,
  mosaicLines,
  nameOf,
  soloAspect,
  whatWasAdded,
  type AddedRow,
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
import type { Album, AlbumActivity as Entry, Asset } from '../types';
import { Avatar, AvatarStack } from './Avatar';
import { PressableScale } from './PressableScale';

/** One-tap things to say, in the box until something is written. */
const QUICK = ['❤️', '😂', '👏'];
/** Between the photos of a post. */
const GAP = 3;

/**
 * What happened in a shared album, newest first, by day: the photos people
 * added, with what they said with them, what they said since, and who joined.
 *
 * The photos carry it. Everything else is a line of text: no boxes, no
 * rules, only space between one thing and the next. The box to say something
 * is at the top, where the new things are, and where no keyboard covers it.
 *
 * web/src/components/AlbumActivity.tsx is the same on the website.
 */
export function AlbumActivity({
  album,
  assets,
  onOpenPhoto,
  onAddPhotos,
  bottomInset,
}: {
  album: Album;
  /** The album's photos, to show the one a comment is about. */
  assets: Asset[];
  onOpenPhoto: (assetId: string, options?: { comments?: boolean }) => void;
  /** Offered when you can add photos. */
  onAddPhotos?: () => void;
  bottomInset: number;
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
  const rows = useMemo(() => buildFeed(items ?? []), [items]);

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
    if (item.type === 'day') {
      return (
        <Text style={[styles.day, index > 0 && styles.dayLater]} accessibilityRole="header">
          {dayLabel(item.createdAt)}
        </Text>
      );
    }

    if (item.type === 'joined') {
      const names = item.users.map((one) => nameOf(one, user?.id));
      const people = item.users.flatMap((one) => (one ? [one] : []));
      return (
        <View style={styles.entry}>
          <View style={styles.head}>
            {people.length > 1 ? (
              <AvatarStack people={people} size={28} max={3} ring={palette.surfaceBase} />
            ) : (
              <Avatar name={people[0]?.name} id={people[0]?.id} size={32} />
            )}
            <Text style={styles.headText}>
              <Text style={styles.name}>{joinNames(names)}</Text> joined
            </Text>
            <Text style={styles.time}>{clockTime(item.createdAt)}</Text>
          </View>
        </View>
      );
    }

    if (item.type === 'comment') {
      const about = item.assetId ? byId.get(item.assetId) : undefined;
      const canDelete = item.user?.id === user?.id || album.ownerId === user?.id;
      return (
        <PressableScale
          scaleTo={0.99}
          style={[styles.entry, styles.comment]}
          onPress={about ? () => onOpenPhoto(about.id, { comments: true }) : undefined}
          onLongPress={canDelete ? () => removeComment(item.id, item.body) : undefined}
          accessibilityHint={about ? 'Opens the photo' : undefined}
        >
          <Avatar name={item.user?.name} id={item.user?.id} size={32} />
          <View style={styles.commentBody}>
            <View style={styles.commentHead}>
              <Text style={styles.name} numberOfLines={1}>
                {nameOf(item.user, user?.id)}
              </Text>
              <Text style={styles.time}>{clockTime(item.createdAt)}</Text>
            </View>
            <Text style={isOnlyEmoji(item.body) ? styles.bigEmoji : styles.said}>{item.body}</Text>
          </View>
          {about && (
            <Image
              source={mediaSource(auth, `/assets/${about.id}/thumbnail`, about.updatedAt)}
              placeholder={thumbhashSource(about.thumbhash)}
              placeholderContentFit="cover"
              onError={retryMediaAuth}
              style={styles.about}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
          )}
        </PressableScale>
      );
    }

    return (
      <View style={styles.entry}>
        <View style={styles.head}>
          <Avatar name={item.user?.name} id={item.user?.id} size={32} />
          <Text style={styles.headText}>
            <Text style={styles.name}>{nameOf(item.user, user?.id)}</Text> added{' '}
            {whatWasAdded(item.assets, item.count)}
          </Text>
          <Text style={styles.time}>{clockTime(item.createdAt)}</Text>
        </View>
        {item.caption ? <Text style={styles.said}>{item.caption}</Text> : null}
        <Mosaic post={item} auth={auth} styles={styles} onOpen={onOpenPhoto} />
      </View>
    );
  };

  return (
    <FlatList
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
      ListHeaderComponent={<Composer onSend={say} onAddPhotos={onAddPhotos} />}
      ListHeaderComponentStyle={styles.composerRow}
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

/** A post's photos, edge to edge in one rounded block; tapping one opens it. */
function Mosaic({
  post,
  auth,
  styles,
  onOpen,
}: {
  post: AddedRow;
  auth: MediaAuth | null;
  styles: ReturnType<typeof makeStyles>;
  onOpen: (assetId: string) => void;
}) {
  const shown = post.assets.slice(0, MOSAIC_MAX);
  const extra = post.count - shown.length;
  const solo = shown.length === 1;
  let next = 0;
  return (
    <View style={styles.mosaic}>
      {mosaicLines(shown.length).map((perLine, line) => (
        <View key={line} style={styles.mosaicLine}>
          {shown.slice(next, (next += perLine)).map((asset) => {
            const last = asset === shown[shown.length - 1];
            return (
              <PressableScale
                key={asset.id}
                scaleTo={0.98}
                onPress={() => onOpen(asset.id)}
                style={[styles.tile, { aspectRatio: solo ? soloAspect(asset) : perLine === 1 ? 16 / 10 : 1 }]}
                accessibilityRole="imagebutton"
                accessibilityLabel={
                  last && extra > 0 ? `Photo, and ${extra} more` : asset.type === 'video' ? 'Video' : 'Photo'
                }
              >
                <Image
                  // At half the screen or more, a thumbnail is too soft.
                  source={mediaSource(auth, `/assets/${asset.id}/${perLine < 3 ? 'preview' : 'thumbnail'}`, asset.updatedAt)}
                  placeholder={thumbhashSource(asset.thumbhash)}
                  placeholderContentFit="cover"
                  onError={retryMediaAuth}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={200}
                  cachePolicy="memory-disk"
                />
                {asset.type === 'video' && !(last && extra > 0) && (
                  <View style={styles.play}>
                    <Ionicons name="play" size={13} color="#fff" />
                  </View>
                )}
                {last && extra > 0 && (
                  <View style={styles.more}>
                    <Text style={styles.moreText}>+{extra}</Text>
                  </View>
                )}
              </PressableScale>
            );
          })}
        </View>
      ))}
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
          <Ionicons name="add" size={24} color={palette.accent} />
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
              <ActivityIndicator color={palette.accentContrast} size="small" />
            ) : (
              <Ionicons name="arrow-up" size={19} color={palette.accentContrast} />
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
      <LoadingPost styles={styles} pulse={pulse} aspect={4 / 3} />
      <LoadingPost styles={styles} pulse={pulse} aspect={2} />
    </View>
  );
}

function LoadingPost({
  styles,
  pulse,
  aspect,
}: {
  styles: ReturnType<typeof makeStyles>;
  pulse: SharedValue<number>;
  aspect: number;
}) {
  const breathing = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Reanimated.View style={[styles.entry, breathing]}>
      <View style={styles.head}>
        <View style={[styles.bone, styles.boneAvatar]} />
        <View style={[styles.bone, styles.boneLine]} />
      </View>
      <View style={[styles.bone, styles.mosaic, { aspectRatio: aspect }]} />
    </Reanimated.View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    list: { paddingHorizontal: spacing.lg, flexGrow: 1 },
    day: {
      marginTop: spacing.lg,
      marginBottom: spacing.lg,
      fontSize: fontSize.lg,
      fontWeight: '700',
      letterSpacing: -0.3,
      color: p.textPrimary,
    },
    dayLater: { marginTop: spacing.sm },

    entry: { marginBottom: spacing.xl + spacing.xs, gap: spacing.md },
    head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    headText: { flex: 1, fontSize: fontSize.md, lineHeight: 20, color: p.textSecondary },
    name: { flexShrink: 1, fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    time: { fontSize: fontSize.sm, color: p.textTertiary, fontVariant: ['tabular-nums'] },
    said: { fontSize: fontSize.md, lineHeight: 22, color: p.textPrimary },
    bigEmoji: { fontSize: 34, lineHeight: 42 },

    comment: { flexDirection: 'row', alignItems: 'flex-start' },
    commentBody: { flex: 1, gap: 2 },
    commentHead: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
    about: { width: 52, height: 52, borderRadius: radius.md, backgroundColor: p.surfaceHover },

    mosaic: { gap: GAP, borderRadius: radius.xl, overflow: 'hidden' },
    mosaicLine: { flexDirection: 'row', gap: GAP },
    tile: { flex: 1, backgroundColor: p.surfaceHover, overflow: 'hidden' },
    play: {
      position: 'absolute',
      left: spacing.sm,
      bottom: spacing.sm,
      width: 26,
      height: 26,
      borderRadius: 13,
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
    moreText: { color: '#fff', fontSize: 22, fontWeight: '600', letterSpacing: -0.3 },

    composerRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.sm,
      paddingTop: spacing.xs,
      paddingBottom: spacing.sm,
    },
    addPhotos: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentMuted,
    },
    box: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
      minHeight: 44,
      paddingRight: spacing.xs,
      borderRadius: 22,
      backgroundColor: p.surfaceRaised,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderDefault,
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
      width: 36,
      height: 36,
      margin: 4,
      marginRight: 0,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accent,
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
    boneAvatar: { width: 32, height: 32, borderRadius: 16 },
    boneLine: { width: 150, height: 12, borderRadius: 6 },
  });
