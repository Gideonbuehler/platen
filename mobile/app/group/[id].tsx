import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { FaceAvatar } from '../../src/components/FaceAvatar';
import { MenuSheet } from '../../src/components/MenuSheet';
import { PhotoGrid } from '../../src/components/PhotoGrid';
import { PressableScale } from '../../src/components/PressableScale';
import { PromptSheet } from '../../src/components/PromptSheet';
import { api } from '../../src/lib/api';
import { showAlert, showError, showToast } from '../../src/lib/dialog';
import { useSession } from '../../src/lib/session';
import { fontSize, spacing } from '../../src/lib/theme';
import type { Asset, PeopleGroup } from '../../src/types';

/** A group of people's photos, with its people across the top and a ⋯ menu. */
export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { palette } = useSession();
  const styles = makeStyles(palette);

  const [group, setGroup] = useState<PeopleGroup | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [sheet, setSheet] = useState<'menu' | 'rename' | null>(null);

  const load = useCallback(async () => {
    try {
      const [detail, page] = await Promise.all([api.group(id), api.groupAssets(id)]);
      setGroup(detail);
      setAssets(page.items);
    } catch (err) {
      showError('Could not load this group', err);
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Again when back from editing it.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const save = async (body: { name?: string; matchAll?: boolean }) => {
    try {
      setGroup(await api.updateGroup(id, body));
      if (body.matchAll !== undefined) {
        setAssets((await api.groupAssets(id)).items);
        showToast(body.matchAll ? 'Only photos with all of them' : 'Photos with any of them', { tone: 'success' });
      }
    } catch (err) {
      showError('Could not change the group', err);
    }
  };

  const confirmDelete = () =>
    showAlert(
      `Delete “${group?.name ?? 'this group'}”?`,
      'The people and their photos stay. Only the group goes.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete group',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteGroup(id);
              router.back();
              showToast('Group deleted', { tone: 'success' });
            } catch (err) {
              showError('Could not delete the group', err);
            }
          },
        },
      ],
      { icon: 'trash-outline', tone: 'danger' },
    );

  return (
    <View style={styles.root}>
      <Stack.Screen
        options={{
          title: group?.name ?? 'Group',
          headerRight: () => (
            <PressableScale onPress={() => setSheet('menu')} hitSlop={12} style={styles.headerButton} accessibilityLabel="Group options">
              <Ionicons name="ellipsis-horizontal" size={22} color={palette.textPrimary} />
            </PressableScale>
          ),
        }}
      />

      <PhotoGrid
        assets={assets}
        loading={loading}
        onRefresh={load}
        header={
          group ? (
            <View style={styles.header}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
                {group.people.map((person) => (
                  <PressableScale key={person.id} style={styles.person} onPress={() => router.push(`/person/${person.id}`)}>
                    <FaceAvatar faceId={person.coverFaceId} size={44} />
                    <Text style={styles.personName} numberOfLines={1}>
                      {person.name ?? 'Unnamed'}
                    </Text>
                  </PressableScale>
                ))}
              </ScrollView>
              <Text style={styles.subtitle}>
                {group.assetCount} {group.assetCount === 1 ? 'photo' : 'photos'}
                {group.matchAll ? ' with all of them together' : ' with any of them'}
              </Text>
            </View>
          ) : null
        }
        empty={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No photos yet</Text>
            <Text style={styles.emptyBody}>
              {group?.matchAll ? 'None have everyone in together. Try showing photos with any of them.' : 'Photos show up here as their faces are found.'}
            </Text>
          </View>
        }
      />

      {sheet === 'menu' && group && (
        <MenuSheet
          title={group.name}
          onClose={() => setSheet((current) => (current === 'menu' ? null : current))}
          items={[
            { icon: 'create-outline', label: 'Rename', onPress: () => setSheet('rename') },
            { icon: 'people-outline', label: 'Choose people', onPress: () => router.push({ pathname: '/group-edit', params: { id } }) },
            {
              icon: group.matchAll ? 'albums-outline' : 'people-circle-outline',
              label: group.matchAll ? 'Show photos with any of them' : 'Only photos with all of them',
              onPress: () => void save({ matchAll: !group.matchAll }),
            },
            { icon: 'trash-outline', label: 'Delete group', onPress: confirmDelete, destructive: true },
          ]}
        />
      )}
      {sheet === 'rename' && group && (
        <PromptSheet
          title="Rename group"
          initial={group.name}
          placeholder="Group name"
          confirmLabel="Save"
          errorTitle="Could not rename the group"
          onSubmit={(name) => save({ name })}
          onClose={() => setSheet(null)}
        />
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    headerButton: { padding: spacing.xs },
    header: { paddingTop: spacing.sm, gap: spacing.xs },
    people: { gap: spacing.md, paddingHorizontal: spacing.md },
    person: { alignItems: 'center', width: 60, gap: 2 },
    personName: { fontSize: fontSize.xs, color: p.textSecondary },
    subtitle: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: fontSize.sm, color: p.textTertiary },
    empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
    emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    emptyBody: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center' },
  });
