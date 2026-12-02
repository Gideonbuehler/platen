import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { showAlert, showError } from '../lib/dialog';
import { retryMediaAuth, useMediaAuth } from '../lib/mediaAuth';
import { mediaSource } from '../lib/mediaSource';
import { haptic } from '../lib/nativeMedia';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { timeAgo } from '../lib/timeAgo';
import type { Album, AlbumActivity as Entry, Asset } from '../types';
import { Avatar } from './Avatar';
import { PressableScale } from './PressableScale';

/** Thumbnails a post shows before "+N". */
const MOSAIC_MAX = 6;
/** One-tap things to say. */
const QUICK = ['❤️', '😂', '🔥', '😍', '👏'];

/**
 * A shared album as a conversation: what people added (with the caption they
 * added it with), what they said, who joined. Newest at the bottom, by the
 * box to say something in, as in a chat.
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
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await api.albumActivity(album.id);
      setItems(page.items);
      setBefore(page.nextBefore);
    } catch (err) {
      setItems((current) => current ?? []);
      showError('Could not load the activity', err);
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
      // Scrolling up again tries again.
    } finally {
      setLoadingMore(false);
    }
  }, [album.id, before, loadingMore]);

  const send = useCallback(
    async (text: string) => {
      const body = text.trim();
      if (!body || sending) return;
      setSending(true);
      try {
        const comment = await api.comment(album.id, body);
        haptic('tick');
        setDraft('');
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
      } catch (err) {
        showError('Could not send that', err);
      } finally {
        setSending(false);
      }
    },
    [album.id, sending],
  );

  const removeComment = useCallback(
    (entry: Entry) => {
      if (entry.kind !== 'comment' || (entry.user?.id !== user?.id && album.ownerId !== user?.id)) return;
      showAlert('Delete this comment?', entry.body ?? '', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteComment(album.id, entry.id);
              setItems((current) => (current ?? []).filter((item) => item.id !== entry.id));
            } catch (err) {
              showError('Could not delete it', err);
            }
          },
        },
      ]);
    },
    [album.id, album.ownerId, user?.id],
  );

  const thumb = (asset: Asset) => mediaSource(auth, `/assets/${asset.id}/thumbnail`, asset.updatedAt);

  const renderItem = ({ item }: { item: Entry }) => {
    const mine = item.user?.id === user?.id;
    const name = mine ? 'You' : (item.user?.name ?? 'Someone');
    const when = timeAgo(item.createdAt);

    if (item.kind === 'joined') {
      return (
        <View style={styles.systemRow}>
          <Text style={styles.system}>
            {name} joined · {when}
          </Text>
        </View>
      );
    }

    if (item.kind === 'comment') {
      const about = item.assetId ? byId.get(item.assetId) : undefined;
      return (
        <PressableScale
          scaleTo={0.99}
          style={styles.row}
          onPress={about ? () => onOpenPhoto(about.id, { comments: true }) : undefined}
          onLongPress={() => removeComment(item)}
          accessibilityHint={about ? 'Opens the photo' : undefined}
        >
          <Avatar name={item.user?.name} id={item.user?.id} size={34} />
          <View style={styles.rowBody}>
            <Text style={styles.meta}>
              <Text style={styles.name}>{name}</Text>
              {about ? ' on a photo' : ''} · {when}
            </Text>
            <View style={[styles.bubble, mine && styles.bubbleMine]}>
              <Text style={[styles.bubbleText, isOnlyEmoji(item.body) && styles.bigEmoji]}>{item.body}</Text>
            </View>
          </View>
          {about && auth && (
            <Image source={thumb(about)} style={styles.aboutThumb} contentFit="cover" cachePolicy="memory-disk" />
          )}
        </PressableScale>
      );
    }

    // Photos added, with what was said with them.
    const shown = item.assets.slice(0, MOSAIC_MAX);
    const extra = item.assetCount - shown.length;
    const columns = shown.length === 1 ? 1 : shown.length <= 4 ? 2 : 3;
    return (
      <View style={styles.row}>
        <Avatar name={item.user?.name} id={item.user?.id} size={34} />
        <View style={styles.rowBody}>
          <Text style={styles.meta}>
            <Text style={styles.name}>{name}</Text> added{' '}
            {item.assetCount === 1 ? 'a photo' : `${item.assetCount} photos`} · {when}
          </Text>
          {item.body ? (
            <View style={[styles.bubble, mine && styles.bubbleMine]}>
              <Text style={styles.bubbleText}>{item.body}</Text>
            </View>
          ) : null}
          <View style={styles.mosaic}>
            {shown.map((asset, index) => (
              <PressableScale
                key={asset.id}
                scaleTo={0.97}
                onPress={() => onOpenPhoto(asset.id)}
                style={[
                  styles.tile,
                  columns === 1 ? styles.tileWide : { width: `${100 / columns - 1.5}%`, aspectRatio: 1 },
                ]}
              >
                {auth && (
                  <Image
                    source={thumb(asset)}
                    onError={retryMediaAuth}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    transition={150}
                    cachePolicy="memory-disk"
                  />
                )}
                {asset.type === 'video' && (
                  <View style={styles.play}>
                    <Ionicons name="play" size={14} color="#fff" />
                  </View>
                )}
                {index === shown.length - 1 && extra > 0 && (
                  <View style={styles.more}>
                    <Text style={styles.moreText}>+{extra}</Text>
                  </View>
                )}
              </PressableScale>
            ))}
          </View>
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      {items === null ? (
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} />
        </View>
      ) : (
        <FlatList
          data={items}
          inverted
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          onEndReached={older}
          onEndReachedThreshold={0.5}
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={palette.textTertiary} /> : null}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="chatbubbles-outline" size={36} color={palette.textTertiary} />
              <Text style={styles.emptyText}>
                Nothing here yet. The photos people add, and what they say about them, show up here.
              </Text>
            </View>
          }
          keyboardShouldPersistTaps="handled"
        />
      )}

      <View style={[styles.composer, { paddingBottom: bottomInset + spacing.sm }]}>
        <View style={styles.quickRow}>
          {onAddPhotos && (
            <PressableScale style={[styles.quick, styles.quickAdd]} onPress={onAddPhotos}>
              <Ionicons name="add" size={16} color={palette.accent} />
              <Text style={styles.quickAddText}>Add photos</Text>
            </PressableScale>
          )}
          {QUICK.map((emoji) => (
            <PressableScale key={emoji} style={styles.quick} onPress={() => void send(emoji)} disabled={sending}>
              <Text style={styles.quickText}>{emoji}</Text>
            </PressableScale>
          ))}
        </View>
        <View style={styles.inputRow}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Say something to everyone…"
            placeholderTextColor={palette.textTertiary}
            style={styles.input}
            multiline
            maxLength={2000}
          />
          <PressableScale
            style={[styles.send, (!draft.trim() || sending) && styles.sendOff]}
            onPress={() => void send(draft)}
            disabled={!draft.trim() || sending}
            accessibilityLabel="Send"
          >
            {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="arrow-up" size={20} color="#fff" />}
          </PressableScale>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** A comment that is only an emoji or two, shown big, as messaging apps do. */
function isOnlyEmoji(text: string | null): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  // Short, with nothing in it from the ordinary ranges of letters, digits and
  // punctuation: emoji live far above them. (No Unicode property classes:
  // not every JavaScript engine the app runs on has them.)
  return (
    trimmed.length > 0 &&
    trimmed.length <= 8 &&
    ![...trimmed].some((char) => (char.codePointAt(0) ?? 0) < 0x2000 && char.trim() !== '')
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    list: { padding: spacing.md, gap: spacing.lg },
    empty: { alignItems: 'center', gap: spacing.md, padding: spacing.xxl, transform: [{ scaleY: -1 }] },
    emptyText: { color: p.textSecondary, fontSize: fontSize.sm, textAlign: 'center', lineHeight: 20 },
    row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    rowBody: { flex: 1, gap: 6 },
    meta: { fontSize: fontSize.xs, color: p.textTertiary },
    name: { color: p.textPrimary, fontWeight: '600' },
    bubble: {
      alignSelf: 'flex-start',
      maxWidth: '100%',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.lg,
      borderTopLeftRadius: 4,
      backgroundColor: p.surfaceRaised,
    },
    bubbleMine: { backgroundColor: p.accentMuted },
    bubbleText: { fontSize: fontSize.md, color: p.textPrimary, lineHeight: 21 },
    bigEmoji: { fontSize: 34, lineHeight: 42 },
    aboutThumb: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: p.surfaceRaised },
    mosaic: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
    tile: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: p.surfaceRaised },
    tileWide: { width: '100%', aspectRatio: 4 / 3 },
    play: {
      position: 'absolute',
      left: 6,
      bottom: 6,
      padding: 4,
      borderRadius: radius.full,
      backgroundColor: 'rgba(0,0,0,0.55)',
    },
    more: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
    moreText: { color: '#fff', fontSize: fontSize.lg, fontWeight: '700' },
    systemRow: { alignItems: 'center' },
    system: {
      fontSize: fontSize.xs,
      color: p.textTertiary,
      paddingHorizontal: spacing.md,
      paddingVertical: 4,
      borderRadius: radius.full,
      backgroundColor: p.surfaceRaised,
      overflow: 'hidden',
    },
    composer: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      gap: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: p.borderSubtle,
      backgroundColor: p.surfaceBase,
    },
    quickRow: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' },
    quick: {
      height: 32,
      minWidth: 40,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    quickText: { fontSize: 18 },
    quickAdd: { flexDirection: 'row', gap: 4, backgroundColor: p.accentMuted },
    quickAddText: { color: p.accent, fontWeight: '600', fontSize: fontSize.sm },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
    input: {
      flex: 1,
      minHeight: 42,
      maxHeight: 120,
      paddingHorizontal: spacing.md,
      paddingTop: 10,
      paddingBottom: 10,
      borderRadius: 21,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    send: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: p.accent },
    sendOff: { opacity: 0.4 },
  });
