import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Reanimated, { FadeInDown } from 'react-native-reanimated';
import { isOnlyEmoji } from '../lib/activityFeed';
import { captureWallClock, formatBytes, placeLine } from '../lib/photoFacts';
import { useSession } from '../lib/session';
import { fontSize, spacing } from '../lib/theme';
import type { ActivityUser, Asset, PhotoSocial } from '../types';
import { Avatar } from './Avatar';

/**
 * What a photo's details and its comments are made of: one sheet, as far as
 * anyone can see. Where and when, the camera's numbers as chips, then what
 * people said, each in a bubble beside their picture, and a box to answer in.
 *
 * PhotoInfo is the panel that follows a swipe up in the viewer;
 * PhotoSocialSheet is the same with a keyboard.
 */

/** Where, when, and how it was taken. */
export function PhotoFacts({ asset }: { asset: Asset }) {
  const styles = useStyles();
  const { exif } = asset;
  const place = exif ? placeLine(exif) : '';
  const taken = captureWallClock(asset.takenAt, asset.takenAtOffset);
  const day = taken.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const time = taken.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const chips = exif
    ? [
        exif.fNumber && `ƒ/${exif.fNumber}`,
        exif.exposureTime && `${exif.exposureTime}s`,
        exif.iso && `ISO ${exif.iso}`,
        exif.focalLength && `${Math.round(exif.focalLength)}mm`,
      ].filter(Boolean)
    : [];
  return (
    <View>
      <Text style={styles.title} accessibilityRole="header">
        {place || day}
      </Text>
      <Text style={styles.when}>{place ? `${day}, ${time}` : time}</Text>
      {chips.length > 0 && (
        <View style={styles.chips}>
          {chips.map((chip) => (
            <Text key={chip} style={styles.chip}>
              {chip}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

/** What people said about it, what came with the photo first. */
export function Comments({
  social,
  onHold,
}: {
  social: PhotoSocial | undefined;
  /** Held down, for one you may delete. */
  onHold?: (commentId: string, user: ActivityUser | null) => (() => void) | undefined;
}) {
  const styles = useStyles();
  const { user } = useSession();
  const name = (who: ActivityUser | null) => (who && who.id === user?.id ? 'You' : (who?.name ?? 'Someone'));
  const empty = !social?.caption && !social?.comments.length;
  return (
    <View>
      <Text style={styles.heading} accessibilityRole="header">
        Comments
      </Text>
      {empty ? (
        <Text style={styles.none}>Nothing yet. Say what you think.</Text>
      ) : (
        <View style={styles.comments}>
          {social.caption ? <Bubble user={social.addedBy} name={name(social.addedBy)} text={social.caption} /> : null}
          {social.comments.map((comment) => (
            <Bubble
              key={comment.id}
              user={comment.user}
              name={name(comment.user)}
              text={comment.body}
              onHold={onHold?.(comment.id, comment.user)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function Bubble({
  user,
  name,
  text,
  onHold,
}: {
  user: ActivityUser | null;
  name: string;
  text: string;
  onHold?: () => void;
}) {
  const styles = useStyles();
  const body = isOnlyEmoji(text) ? (
    <Text style={styles.bigEmoji}>{text}</Text>
  ) : (
    <View style={styles.bubble}>
      <Text style={styles.bubbleText}>{text}</Text>
    </View>
  );
  return (
    <Reanimated.View entering={FadeInDown.duration(320)} style={styles.comment}>
      <Avatar name={user?.name} id={user?.id} size={32} />
      <View style={styles.said}>
        <Text style={styles.name}>{name}</Text>
        {onHold ? (
          <Pressable onLongPress={onHold} accessibilityHint="Hold to delete">
            {body}
          </Pressable>
        ) : (
          body
        )}
      </View>
    </Reanimated.View>
  );
}

/** The viewer's own panel: the facts, the comments where there can be any, and the file. */
export const PhotoInfo = memo(function PhotoInfo({
  asset,
  shared,
  social,
  onComment,
}: {
  asset: Asset;
  /** In a shared album, where people can say something about it. */
  shared: boolean;
  social: PhotoSocial | undefined;
  /** Opens the comments, ready to write one if `write`. */
  onComment: (write: boolean) => void;
}) {
  const styles = useStyles();
  const { exif } = asset;
  const camera = [exif?.make, exif?.model].filter(Boolean).join(' ');
  const file = [
    asset.fileSize > 0 ? formatBytes(asset.fileSize) : null,
    asset.width && asset.height ? `${asset.width} × ${asset.height}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <PhotoFacts asset={asset} />
        {shared && (
          <Pressable onPress={() => onComment(false)} accessibilityHint="Opens the comments">
            <Comments social={social} />
          </Pressable>
        )}
        <View style={styles.facts}>
          {camera ? <Fact icon="camera-outline" primary={camera} secondary={exif?.lens} /> : null}
          <Fact icon="document-outline" primary={asset.originalFilename} secondary={file} />
          {exif?.latitude != null && exif.longitude != null && (
            <Fact icon="location-outline" primary={`${exif.latitude.toFixed(4)}, ${exif.longitude.toFixed(4)}`} />
          )}
        </View>
      </ScrollView>
      {shared && (
        <Pressable
          style={[styles.field, styles.fieldEmpty]}
          onPress={() => onComment(true)}
          accessibilityRole="button"
          accessibilityLabel="Add a comment"
        >
          <Text style={styles.placeholder}>Add a comment</Text>
          <View style={styles.send}>
            <Ionicons name="arrow-up" size={20} color="#fff" />
          </View>
        </Pressable>
      )}
    </>
  );
});

function Fact({
  icon,
  primary,
  secondary,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  primary: string;
  secondary?: string | null;
}) {
  const styles = useStyles();
  const { palette } = useSession();
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={18} color={palette.textSecondary} />
      <View style={styles.factText}>
        <Text style={styles.factPrimary}>{primary}</Text>
        {secondary ? <Text style={styles.factSecondary}>{secondary}</Text> : null}
      </View>
    </View>
  );
}

function useStyles() {
  const { palette } = useSession();
  return useMemo(() => makeStyles(palette), [palette]);
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    content: { paddingHorizontal: 20, paddingTop: spacing.sm, paddingBottom: 20 },
    title: { fontSize: 23, lineHeight: 29, fontWeight: '600', letterSpacing: -0.46, color: p.textPrimary },
    when: { fontSize: 14, lineHeight: 20, color: p.textSoft },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 15 },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 15,
      overflow: 'hidden',
      backgroundColor: p.chipOnGlass,
      fontSize: fontSize.sm,
      fontVariant: ['tabular-nums'],
      color: p.textPrimary,
    },
    heading: { marginTop: 22, marginBottom: 12, fontSize: 15, fontWeight: '600', color: p.textPrimary },
    none: { fontSize: 14, color: p.textSoft },
    comments: { gap: 14 },
    comment: { flexDirection: 'row', alignItems: 'flex-end', gap: 9 },
    said: { flex: 1, alignItems: 'flex-start' },
    name: { paddingLeft: 4, paddingBottom: 4, fontSize: 12, color: p.textSoft },
    bubble: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 18,
      borderBottomLeftRadius: 6,
      backgroundColor: p.bubbleOnGlass,
    },
    bubbleText: { fontSize: 15, lineHeight: 21, color: p.textPrimary },
    bigEmoji: { fontSize: 34, lineHeight: 42 },
    facts: { gap: spacing.md, marginTop: 22 },
    fact: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    factText: { flex: 1 },
    factPrimary: { fontSize: fontSize.sm, color: p.textSoft },
    factSecondary: { marginTop: 1, fontSize: 12, color: p.textTertiary },
    field: {
      flexDirection: 'row',
      minHeight: 52,
      margin: 12,
      marginTop: 0,
      paddingLeft: 18,
      paddingRight: 3,
      borderRadius: 26,
      borderWidth: 1,
      borderColor: p.glassEdge,
      backgroundColor: p.surfaceHover,
    },
    fieldEmpty: { alignItems: 'center' },
    placeholder: { flex: 1, fontSize: 15, color: p.textSecondary },
    send: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentStrong,
    },
  });
