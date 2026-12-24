import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { showAlert, showError } from '../lib/dialog';
import { haptic } from '../lib/nativeMedia';
import { REACTIONS } from '../lib/reactions';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { timeAgo } from '../lib/timeAgo';
import type { Asset, PhotoSocial, ReactionSummary } from '../types';
import { Comments, PhotoFacts } from './PhotoDetails';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/**
 * A photo's life in a shared album: where and when it was taken, who added it,
 * everyone's reactions, and what people said about it, with a box to answer in.
 */
export function PhotoSocialSheet({
  albumId,
  albumOwnerId,
  asset,
  loaded,
  write = false,
  onClose,
  onChanged,
}: {
  albumId: string;
  albumOwnerId: string;
  asset: Asset;
  /** What the viewer already has of it, shown until the latest arrives. */
  loaded?: PhotoSocial;
  /** Opened to write a comment: the keyboard comes up with it. */
  write?: boolean;
  onClose: () => void;
  /** Reactions or comments changed: the viewer's own counts follow. */
  onChanged?: (social: PhotoSocial) => void;
}) {
  const assetId = asset.id;
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [social, setSocial] = useState<PhotoSocial | null>(loaded ?? null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api
      .photoSocial(albumId, assetId)
      .then(setSocial)
      .catch((err: unknown) => showError('Could not load the comments', err));
  }, [albumId, assetId]);

  // Once the sheet is up; asked for sooner, Android brings no keyboard.
  const input = useRef<TextInput>(null);
  const scroller = useRef<ScrollView>(null);
  const ready = social !== null;
  useEffect(() => {
    if (!write || !ready) return;
    const timer = setTimeout(() => input.current?.focus(), 380);
    return () => clearTimeout(timer);
  }, [write, ready]);
  const toNewest = () => setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 120);

  const update = useCallback(
    (next: PhotoSocial) => {
      setSocial(next);
      onChanged?.(next);
    },
    [onChanged],
  );

  const react = async (emoji: string) => {
    if (!social) return;
    const mine = social.reactions.find((reaction) => reaction.mine)?.emoji;
    haptic('tick');
    try {
      const reactions = await api.react(albumId, assetId, mine === emoji ? null : emoji);
      update({ ...social, reactions });
    } catch (err) {
      showError('Could not react', err);
    }
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || !social || sending) return;
    setSending(true);
    try {
      const comment = await api.comment(albumId, body, assetId);
      setDraft('');
      update({ ...social, comments: [...social.comments, comment] });
      toNewest();
    } catch (err) {
      showError('Could not send that', err);
    } finally {
      setSending(false);
    }
  };

  const remove = (commentId: string) => {
    if (!social) return;
    showAlert('Delete this comment?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.deleteComment(albumId, commentId);
            update({ ...social, comments: social.comments.filter((comment) => comment.id !== commentId) });
          } catch (err) {
            showError('Could not delete it', err);
          }
        },
      },
    ]);
  };

  const counts = new Map<string, ReactionSummary>((social?.reactions ?? []).map((reaction) => [reaction.emoji, reaction]));
  const who = (social?.reactions ?? [])
    .map((reaction) => `${reaction.emoji} ${reaction.names.join(', ')}`)
    .join('   ');

  return (
    <Sheet onClosed={onClose} style={styles.sheet}>
      {() => (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.body}>
          {!social ? (
            <ActivityIndicator color={palette.accent} style={{ margin: spacing.xl }} />
          ) : (
            <>
              <ScrollView
                ref={scroller}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <PhotoFacts asset={asset} />
                {social.addedBy && (
                  <Text style={styles.added}>
                    Added by {social.addedBy.id === user?.id ? 'you' : social.addedBy.name}
                    {social.addedAt ? ` · ${timeAgo(social.addedAt)}` : ''}
                  </Text>
                )}
                <View style={styles.reactions}>
                  {REACTIONS.map((emoji) => {
                    const entry = counts.get(emoji);
                    return (
                      <PressableScale
                        key={emoji}
                        scaleTo={0.9}
                        style={[styles.reaction, entry?.mine && styles.reactionMine]}
                        onPress={() => void react(emoji)}
                        accessibilityLabel={`React ${emoji}${entry ? `, ${entry.count} so far` : ''}`}
                      >
                        <Text style={styles.reactionEmoji}>{emoji}</Text>
                        {entry && <Text style={styles.reactionCount}>{entry.count}</Text>}
                      </PressableScale>
                    );
                  })}
                </View>
                {who ? <Text style={styles.added}>{who}</Text> : null}
                <Comments
                  social={social}
                  onHold={(id, by) =>
                    by?.id === user?.id || albumOwnerId === user?.id ? () => remove(id) : undefined
                  }
                />
              </ScrollView>

              <View style={styles.field}>
                <TextInput
                  ref={input}
                  value={draft}
                  onChangeText={setDraft}
                  onFocus={toNewest}
                  placeholder="Add a comment"
                  placeholderTextColor={palette.textSecondary}
                  style={styles.input}
                  multiline
                  maxLength={2000}
                />
                <PressableScale
                  style={styles.send}
                  onPress={() => void send()}
                  disabled={!draft.trim() || sending}
                  accessibilityLabel="Send comment"
                >
                  {sending ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Ionicons name="arrow-up" size={20} color="#fff" />
                  )}
                </PressableScale>
              </View>
            </>
          )}
        </KeyboardAvoidingView>
      )}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    sheet: { paddingBottom: 0 },
    body: { flexShrink: 1 },
    content: { paddingHorizontal: 20, paddingBottom: 20 },
    added: { marginTop: spacing.md, fontSize: 13, color: p.textSecondary },
    reactions: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.md },
    reaction: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      height: 40,
      minWidth: 44,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.full,
      backgroundColor: p.chipOnGlass,
    },
    reactionMine: { backgroundColor: p.selected },
    reactionEmoji: { fontSize: 20 },
    reactionCount: { fontSize: fontSize.xs, color: p.textPrimary, fontWeight: '600' },
    // The same box as PhotoInfo's, with somewhere to type.
    field: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      minHeight: 52,
      margin: 12,
      marginTop: 0,
      paddingLeft: 18,
      paddingRight: 3,
      paddingVertical: 3,
      borderRadius: 26,
      borderWidth: 1,
      borderColor: p.glassEdge,
      backgroundColor: p.surfaceHover,
    },
    input: {
      flex: 1,
      maxHeight: 110,
      paddingHorizontal: 0,
      paddingTop: 12,
      paddingBottom: 12,
      fontSize: 15,
      lineHeight: 20,
      color: p.textPrimary,
    },
    send: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentStrong,
    },
  });
