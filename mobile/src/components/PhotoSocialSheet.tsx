import { useCallback, useEffect, useMemo, useState } from 'react';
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
import type { PhotoSocial, ReactionSummary } from '../types';
import { Avatar } from './Avatar';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/**
 * A photo's life in a shared album: who added it and what they said with it,
 * everyone's reactions, and the comments on it, with a box to add one.
 */
export function PhotoSocialSheet({
  albumId,
  albumOwnerId,
  assetId,
  onClose,
  onChanged,
}: {
  albumId: string;
  albumOwnerId: string;
  assetId: string;
  onClose: () => void;
  /** Reactions or comments changed: the viewer's own counts follow. */
  onChanged?: (social: PhotoSocial) => void;
}) {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [social, setSocial] = useState<PhotoSocial | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api
      .photoSocial(albumId, assetId)
      .then(setSocial)
      .catch((err: unknown) => showError('Could not load the comments', err));
  }, [albumId, assetId]);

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
    <Sheet onClosed={onClose}>
      {() => (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.body}>
          {!social ? (
            <ActivityIndicator color={palette.accent} style={{ margin: spacing.xl }} />
          ) : (
            <>
              {social.addedBy && (
                <View style={styles.header}>
                  <Avatar name={social.addedBy.name} id={social.addedBy.id} size={36} />
                  <View style={styles.headerText}>
                    <Text style={styles.meta}>
                      <Text style={styles.name}>{social.addedBy.id === user?.id ? 'You' : social.addedBy.name}</Text>{' '}
                      added this{social.addedAt ? ` · ${timeAgo(social.addedAt)}` : ''}
                    </Text>
                    {social.caption ? <Text style={styles.caption}>“{social.caption}”</Text> : null}
                  </View>
                </View>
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
              {who ? <Text style={styles.who}>{who}</Text> : null}

              <ScrollView style={styles.comments} contentContainerStyle={styles.commentsBody} keyboardShouldPersistTaps="handled">
                {social.comments.length === 0 ? (
                  <Text style={styles.none}>No comments yet. Say what you think.</Text>
                ) : (
                  social.comments.map((comment) => {
                    const mine = comment.user?.id === user?.id;
                    const canDelete = mine || albumOwnerId === user?.id;
                    return (
                      <PressableScale
                        key={comment.id}
                        scaleTo={0.99}
                        style={styles.comment}
                        onLongPress={canDelete ? () => remove(comment.id) : undefined}
                      >
                        <Avatar name={comment.user?.name} id={comment.user?.id} size={28} />
                        <View style={styles.commentBody}>
                          <Text style={styles.meta}>
                            <Text style={styles.name}>{mine ? 'You' : (comment.user?.name ?? 'Someone')}</Text> ·{' '}
                            {timeAgo(comment.createdAt)}
                          </Text>
                          <Text style={styles.commentText}>{comment.body}</Text>
                        </View>
                      </PressableScale>
                    );
                  })
                )}
              </ScrollView>

              <View style={styles.inputRow}>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Add a comment…"
                  placeholderTextColor={palette.textTertiary}
                  style={styles.input}
                  multiline
                  maxLength={2000}
                />
                <PressableScale
                  style={[styles.send, (!draft.trim() || sending) && styles.sendOff]}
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
    body: { paddingHorizontal: spacing.lg, gap: spacing.md },
    header: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    headerText: { flex: 1, gap: 4 },
    meta: { fontSize: fontSize.xs, color: p.textTertiary },
    name: { color: p.textPrimary, fontWeight: '600' },
    caption: { fontSize: fontSize.md, color: p.textPrimary, lineHeight: 21 },
    reactions: { flexDirection: 'row', justifyContent: 'space-between' },
    reaction: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      height: 40,
      minWidth: 44,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.full,
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    reactionMine: { backgroundColor: p.accentMuted, borderColor: p.accent },
    reactionEmoji: { fontSize: 20 },
    reactionCount: { fontSize: fontSize.xs, color: p.textSecondary, fontWeight: '600' },
    who: { fontSize: fontSize.xs, color: p.textTertiary },
    comments: { maxHeight: 280 },
    commentsBody: { gap: spacing.md, paddingVertical: spacing.xs },
    none: { fontSize: fontSize.sm, color: p.textTertiary, textAlign: 'center', paddingVertical: spacing.md },
    comment: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    commentBody: { flex: 1, gap: 2 },
    commentText: { fontSize: fontSize.md, color: p.textPrimary, lineHeight: 21 },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingBottom: spacing.sm },
    input: {
      flex: 1,
      minHeight: 42,
      maxHeight: 110,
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
