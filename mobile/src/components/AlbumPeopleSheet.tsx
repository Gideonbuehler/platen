import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { showAlert, showError, showToast } from '../lib/dialog';
import { shareInvite, textInvite } from '../lib/invite';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import type { Album } from '../types';
import { Avatar } from './Avatar';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/**
 * Who is in a shared album, and inviting more: by text, or any other way.
 * Its owner can take people out; anyone else can leave.
 */
export function AlbumPeopleSheet({
  album,
  onClose,
  onChanged,
  onLeft,
}: {
  album: Album;
  onClose: () => void;
  onChanged: () => void;
  onLeft: () => void;
}) {
  const { palette, user } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const owned = album.ownerId === user?.id;

  const invite = async (how: 'text' | 'share') => {
    try {
      if (how === 'text') await textInvite(album);
      else await shareInvite(album);
    } catch (err) {
      showError('Could not make an invitation', err);
    }
  };

  const remove = (person: { id: string; name: string }) =>
    showAlert(`Take ${person.name} out of ${album.name}?`, 'They will no longer see it. Photos they added stay, unless they take them out.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Take out',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.removeMember(album.id, person.id);
            onChanged();
          } catch (err) {
            showError('Could not do that', err);
          }
        },
      },
    ]);

  const leave = () =>
    showAlert(`Leave ${album.name}?`, 'You will no longer see it. Photos you added stay in it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.removeMember(album.id, user!.id);
            showToast(`Left ${album.name}`, { tone: 'success' });
            onLeft();
          } catch (err) {
            showError('Could not leave it', err);
          }
        },
      },
    ]);

  const people = [
    { id: album.ownerId, name: album.ownerName, role: 'Owner', canRemove: false },
    ...album.sharedWith.map((person) => ({
      id: person.id,
      name: person.name,
      role: person.canEdit ? 'Can add photos' : 'Can look and comment',
      canRemove: owned,
    })),
  ];

  return (
    <Sheet onClosed={onClose}>
      {(close) => (
        <View style={styles.body}>
          <Text style={styles.title}>People in {album.name}</Text>

          {album.canEdit && (
            <View style={styles.inviteRow}>
              <PressableScale style={[styles.invite, styles.invitePrimary]} onPress={() => close(() => void invite('text'))}>
                <Ionicons name="chatbubble-ellipses-outline" size={18} color="#fff" />
                <Text style={styles.invitePrimaryText}>Invite by text</Text>
              </PressableScale>
              <PressableScale style={styles.invite} onPress={() => close(() => void invite('share'))}>
                <Ionicons name="share-social-outline" size={18} color={palette.textPrimary} />
                <Text style={styles.inviteText}>Other ways</Text>
              </PressableScale>
            </View>
          )}
          <Text style={styles.hint}>
            Anyone with the link can join for 30 days. If they have no account on your server, the link lets them make one.
          </Text>

          <ScrollView style={styles.list}>
            {people.map((person) => (
              <View key={person.id} style={styles.person}>
                <Avatar name={person.name} id={person.id} size={36} />
                <View style={styles.personText}>
                  <Text style={styles.name}>
                    {person.name}
                    {person.id === user?.id ? ' (you)' : ''}
                  </Text>
                  <Text style={styles.role}>{person.role}</Text>
                </View>
                {person.canRemove && (
                  <PressableScale onPress={() => close(() => remove(person))} hitSlop={10} accessibilityLabel={`Take ${person.name} out`}>
                    <Ionicons name="close-circle-outline" size={22} color={palette.textTertiary} />
                  </PressableScale>
                )}
              </View>
            ))}
          </ScrollView>

          {!owned && (
            <PressableScale style={styles.leave} onPress={() => close(leave)}>
              <Text style={styles.leaveText}>Leave album</Text>
            </PressableScale>
          )}
        </View>
      )}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
    title: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    inviteRow: { flexDirection: 'row', gap: spacing.sm },
    invite: {
      flex: 1,
      flexDirection: 'row',
      gap: spacing.xs,
      height: 44,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    invitePrimary: { backgroundColor: p.accent },
    invitePrimaryText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    inviteText: { color: p.textPrimary, fontWeight: '600', fontSize: fontSize.sm },
    hint: { fontSize: fontSize.xs, color: p.textTertiary, lineHeight: 17 },
    list: { maxHeight: 320 },
    person: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
    personText: { flex: 1 },
    name: { fontSize: fontSize.md, color: p.textPrimary, fontWeight: '500' },
    role: { fontSize: fontSize.xs, color: p.textTertiary, marginTop: 2 },
    leave: { alignItems: 'center', paddingVertical: spacing.md },
    leaveText: { color: p.danger, fontWeight: '600', fontSize: fontSize.md },
  });
