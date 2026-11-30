import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { FaceAvatar } from '../src/components/FaceAvatar';
import { PressableScale } from '../src/components/PressableScale';
import { api } from '../src/lib/api';
import { showError, showToast } from '../src/lib/dialog';
import { haptic } from '../src/lib/nativeMedia';
import { useSession } from '../src/lib/session';
import { fontSize, radius, spacing } from '../src/lib/theme';
import type { Person } from '../src/types';

/**
 * Making a group of people, or changing one: its name, who is in it, and
 * whether its photos are any of them or only all of them together.
 */
const COLUMNS = 4;

export default function GroupEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const [people, setPeople] = useState<Person[] | null>(null);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [together, setTogether] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [everyone, group] = await Promise.all([api.people(), id ? api.group(id) : Promise.resolve(null)]);
        // Named people first: the unnamed ones are faces still waiting for a name.
        setPeople([...everyone].sort((a, b) => Number(!a.name) - Number(!b.name)));
        if (group) {
          setName(group.name);
          setChosen(new Set(group.people.map((person) => person.id)));
          setTogether(group.matchAll);
        }
      } catch (err) {
        showError('Could not load people', err);
      }
    })();
  }, [id]);

  const toggle = (personId: string) => {
    haptic('tick');
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  };

  const ready = name.trim().length > 0 && chosen.size > 0 && !saving;
  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      const body = { name: name.trim(), personIds: [...chosen], matchAll: together };
      const group = id ? await api.updateGroup(id, body) : await api.createGroup(body);
      showToast(id ? 'Group saved' : `Made “${group.name}”`, { tone: 'success' });
      if (id) router.back();
      else router.replace(`/group/${group.id}`);
    } catch (err) {
      showError('Could not save the group', err);
      setSaving(false);
    }
  };

  return (
    <View style={styles.root}>
      <Stack.Screen
        options={{
          title: id ? 'Edit group' : 'New group',
          headerRight: () => (
            <PressableScale onPress={() => void save()} disabled={!ready} style={[styles.save, !ready && styles.disabled]}>
              {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveText}>Save</Text>}
            </PressableScale>
          ),
        }}
      />

      {!people ? (
        <ActivityIndicator color={palette.accent} style={{ marginTop: spacing.xxl }} />
      ) : (
        <FlatList
          data={people}
          keyExtractor={(person) => person.id}
          numColumns={COLUMNS}
          contentContainerStyle={styles.list}
          columnWrapperStyle={styles.row}
          ListHeaderComponent={
            <View style={styles.header}>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Group name, like Family"
                placeholderTextColor={palette.textTertiary}
                style={styles.input}
                autoFocus={!id}
                returnKeyType="done"
              />
              <View style={styles.together}>
                <View style={styles.togetherText}>
                  <Text style={styles.togetherTitle}>Only photos with all of them</Text>
                  <Text style={styles.togetherBody}>
                    {together ? 'Shows photos where everyone chosen is in the picture.' : 'Shows photos with any of them in.'}
                  </Text>
                </View>
                <Switch value={together} onValueChange={setTogether} trackColor={{ true: palette.accent }} />
              </View>
              <Text style={styles.pick}>
                {chosen.size === 0 ? 'Choose who is in it' : `${chosen.size} chosen`}
              </Text>
            </View>
          }
          ListEmptyComponent={
            <Text style={styles.empty}>
              No people yet. Faces are found as photos are processed; give them names under Library → People.
            </Text>
          }
          renderItem={({ item }) => {
            const picked = chosen.has(item.id);
            return (
              <PressableScale scaleTo={0.94} style={styles.person} onPress={() => toggle(item.id)}>
                <View>
                  <FaceAvatar faceId={item.coverFaceId} size={64} />
                  {picked && (
                    <View style={styles.check}>
                      <Ionicons name="checkmark" size={14} color="#fff" />
                    </View>
                  )}
                </View>
                <Text style={[styles.personName, picked && styles.personPicked]} numberOfLines={1}>
                  {item.name ?? 'Unnamed'}
                </Text>
              </PressableScale>
            );
          }}
        />
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    save: {
      height: 34,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      backgroundColor: p.accent,
      justifyContent: 'center',
    },
    disabled: { opacity: 0.4 },
    saveText: { color: '#fff', fontWeight: '600', fontSize: fontSize.sm },
    list: { padding: spacing.md, gap: spacing.lg },
    row: { justifyContent: 'flex-start', gap: spacing.sm },
    header: { gap: spacing.md, marginBottom: spacing.sm },
    input: {
      height: 48,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    together: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
    },
    togetherText: { flex: 1, gap: 2 },
    togetherTitle: { color: p.textPrimary, fontSize: fontSize.md, fontWeight: '500' },
    togetherBody: { color: p.textSecondary, fontSize: fontSize.sm },
    pick: { color: p.textSecondary, fontSize: fontSize.sm, marginTop: spacing.sm },
    person: { width: `${100 / COLUMNS - 3}%`, alignItems: 'center', gap: spacing.xs },
    check: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 22,
      height: 22,
      borderRadius: radius.full,
      borderWidth: 2,
      borderColor: p.surfaceBase,
      backgroundColor: p.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    personName: { fontSize: fontSize.xs, color: p.textSecondary, textAlign: 'center' },
    personPicked: { color: p.textPrimary, fontWeight: '600' },
    empty: { color: p.textSecondary, textAlign: 'center', padding: spacing.xl, lineHeight: 20 },
  });
