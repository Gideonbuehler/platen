import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WidgetConfigurationScreenProps } from 'react-native-android-widget';
import { api } from '../../lib/api';
import { dark as palette, fontSize, radius, spacing } from '../../lib/theme';
import { readSnapshot } from '../snapshot';
import { readRotation, setWidgetSource, sourceKey, writeRotation, type WidgetSource } from '../sources';
import { buildRotation, currentSlot } from '../update';
import { PhotoWidget } from './PhotoWidget';

/**
 * What Android shows when a photo widget is added, or long-pressed and
 * reconfigured: on this day and favourites, or a person or group whose photos
 * it rotates through, a new one every half hour.
 *
 * It runs in a screen of its own, outside the app's navigation and theme, so
 * it brings its own (dark) colours and talks to the server directly.
 */

type Choice = { key: string; label: string; detail: string; source: WidgetSource };

export function WidgetConfigurationScreen({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [people, groups] = await Promise.all([api.people(), api.groups().catch(() => [])]);
        setChoices([
          {
            key: 'memories',
            label: 'On this day',
            detail: 'Photos from this day in past years, or favourites',
            source: { kind: 'memories' },
          },
          ...groups.map((group) => ({
            key: `group:${group.id}`,
            label: group.name,
            detail: `Group · ${group.assetCount} photos`,
            source: { kind: 'group' as const, id: group.id, name: group.name },
          })),
          ...people
            .filter((person) => person.name)
            .map((person) => ({
              key: `person:${person.id}`,
              label: person.name!,
              detail: `${person.assetCount} photos`,
              source: { kind: 'person' as const, id: person.id, name: person.name! },
            })),
        ]);
      } catch {
        setError('Sign in to Platen first, then add the widget again.');
      }
    })();
  }, []);

  const choose = async (choice: Choice) => {
    setSaving(choice.key);
    try {
      await setWidgetSource(widgetInfo.widgetId, choice.source);
      const snapshot = await readSnapshot();
      let photo = snapshot.photo;
      if (choice.source.kind !== 'memories') {
        const key = sourceKey(choice.source);
        const rotation = await buildRotation(choice.source, currentSlot(), await readRotation(key));
        await writeRotation(key, rotation);
        photo = rotation.photos[0] ?? snapshot.photo;
      }
      renderWidget(
        <PhotoWidget
          snapshot={snapshot}
          photo={photo}
          width={widgetInfo.width > 0 ? widgetInfo.width : 160}
          height={widgetInfo.height > 0 ? widgetInfo.height : 160}
        />,
      );
      setResult('ok');
    } catch {
      setError('Could not load those photos. Check the connection to your server and try again.');
      setSaving(null);
    }
  };

  return (
    <View style={styles.root}>
      <Text style={styles.title}>Show in this widget</Text>
      {error ? (
        <>
          <Text style={styles.message}>{error}</Text>
          <Pressable style={styles.cancel} onPress={() => setResult('cancel')}>
            <Text style={styles.cancelText}>Close</Text>
          </Pressable>
        </>
      ) : !choices ? (
        <ActivityIndicator color={palette.accent} style={{ marginTop: spacing.xl }} />
      ) : (
        <>
          <FlatList
            data={choices}
            keyExtractor={(choice) => choice.key}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                onPress={() => void choose(item)}
                disabled={saving !== null}
              >
                <View style={styles.rowText}>
                  <Text style={styles.label}>{item.label}</Text>
                  <Text style={styles.detail}>{item.detail}</Text>
                </View>
                {saving === item.key && <ActivityIndicator color={palette.accent} />}
              </Pressable>
            )}
          />
          <Pressable style={styles.cancel} onPress={() => setResult('cancel')} disabled={saving !== null}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.surfaceBase, paddingTop: spacing.xxl, paddingHorizontal: spacing.lg },
  title: { color: palette.textPrimary, fontSize: fontSize.lg, fontWeight: '600', marginBottom: spacing.md },
  message: { color: palette.textSecondary, fontSize: fontSize.md, lineHeight: 22 },
  list: { gap: spacing.xs, paddingBottom: spacing.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: palette.surfaceRaised,
  },
  rowPressed: { backgroundColor: palette.surfaceHover },
  rowText: { flex: 1, gap: 2 },
  label: { color: palette.textPrimary, fontSize: fontSize.md, fontWeight: '500' },
  detail: { color: palette.textSecondary, fontSize: fontSize.sm },
  cancel: { alignSelf: 'center', padding: spacing.lg },
  cancelText: { color: palette.textSecondary, fontSize: fontSize.md },
});
