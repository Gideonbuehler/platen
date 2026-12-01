import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import type { WidgetConfigurationScreenProps } from 'react-native-android-widget';
import { api } from '../../lib/api';
import { dark as palette, fontSize, radius, spacing } from '../../lib/theme';
import { readSnapshot } from '../snapshot';
import { canFlipWidgetPhotos, showPhotoFlipper } from '../../lib/nativeMedia';
import {
  FLIP_ROTATION_SIZE,
  flips,
  optionsFor,
  ROTATE_CHOICES,
  ROTATION_SIZE,
  rotationSlotMs,
  type WidgetOptions,
} from '../options';
import {
  readRotation,
  readWidgetOptions,
  readWidgetSources,
  setWidgetOptions,
  setWidgetSource,
  sourceKey,
  writeRotation,
  type WidgetSource,
} from '../sources';
import { buildRotation, rotationSlot } from '../update';
import { PhotoWidget } from './PhotoWidget';

/**
 * What Android shows when a photo widget is added, or long-pressed and
 * reconfigured: on this day and favourites, or a person or group whose photos
 * it rotates through; whether the name and date show across the bottom; and
 * how long each photo stays up.
 *
 * It runs in a screen of its own, outside the app's navigation and theme, so
 * it brings its own (dark) colours and talks to the server directly.
 */

type Choice = { key: string; label: string; detail: string; source: WidgetSource };

export function WidgetConfigurationScreen({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Reconfiguring starts from what this widget has now.
  const [options, setOptions] = useState<WidgetOptions | null>(null);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [stored, sources] = await Promise.all([readWidgetOptions(), readWidgetSources()]);
      setOptions(optionsFor(widgetInfo.widgetId, stored));
      const source = sources[String(widgetInfo.widgetId)];
      setCurrent(source ? sourceKey(source) : null);
    })();
  }, [widgetInfo.widgetId]);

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
    const chosen = options ?? optionsFor(widgetInfo.widgetId, {});
    setSaving(choice.key);
    try {
      await setWidgetSource(widgetInfo.widgetId, choice.source);
      await setWidgetOptions(widgetInfo.widgetId, chosen);
      const snapshot = await readSnapshot();
      let photo = snapshot.photo;
      if (choice.source.kind !== 'memories') {
        const key = sourceKey(choice.source);
        const previous = await readRotation(key);
        const slotMs = rotationSlotMs(chosen.rotateEveryMs);
        const slot = rotationSlot(slotMs);
        const fast = flips(chosen.rotateEveryMs) && canFlipWidgetPhotos();
        const size = fast ? FLIP_ROTATION_SIZE : ROTATION_SIZE;
        // Kept when it is still this slot's, so changing only the caption
        // does not swap the photo on show.
        const rotation =
          previous &&
          previous.slot === slot &&
          previous.slotMs === slotMs &&
          (previous.size ?? ROTATION_SIZE) === size &&
          previous.photos.length > 0
            ? previous
            : { ...(await buildRotation(choice.source, slot, previous, size)), slotMs, size };
        await writeRotation(key, rotation);
        photo = rotation.photos[0] ?? snapshot.photo;

        // A fast interval: hand the home screen the whole rotation to flip through.
        if (fast && rotation.photos.length > 0) {
          await showPhotoFlipper(
            widgetInfo.widgetId,
            rotation.photos.map(({ assetId, base64, title, subtitle }) => ({ assetId, base64, title, subtitle })),
            chosen.rotateEveryMs,
            chosen.showCaption,
            widgetInfo.width > 0 ? widgetInfo.width : 160,
            widgetInfo.height > 0 ? widgetInfo.height : 160,
          );
          setResult('ok');
          return;
        }
      }
      renderWidget(
        <PhotoWidget
          snapshot={snapshot}
          photo={photo}
          showCaption={chosen.showCaption}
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

  const currentChoice = choices?.find((choice) => choice.key === current) ?? null;

  return (
    <View style={styles.root}>
      <Text style={styles.title}>Photo widget</Text>
      {error ? (
        <>
          <Text style={styles.message}>{error}</Text>
          <Pressable style={styles.cancel} onPress={() => setResult('cancel')}>
            <Text style={styles.cancelText}>Close</Text>
          </Pressable>
        </>
      ) : !choices || !options ? (
        <ActivityIndicator color={palette.accent} style={{ marginTop: spacing.xl }} />
      ) : (
        <>
          <View style={styles.options}>
            <View style={styles.optionRow}>
              <View style={styles.rowText}>
                <Text style={styles.label}>Show name and date</Text>
                <Text style={styles.detail}>Across the bottom of the photo</Text>
              </View>
              <Switch
                value={options.showCaption}
                onValueChange={(showCaption) => setOptions({ ...options, showCaption })}
                trackColor={{ true: palette.accent, false: palette.surfaceHover }}
                thumbColor="#ffffff"
              />
            </View>
            <View style={styles.optionColumn}>
              <Text style={styles.label}>Change photo every</Text>
              <Text style={styles.detail}>For a person or group</Text>
              <View style={styles.chips}>
                {ROTATE_CHOICES.filter((choice) => !choice.flips || canFlipWidgetPhotos()).map((choice) => {
                  const active = choice.ms === options.rotateEveryMs;
                  return (
                    <Pressable
                      key={choice.ms}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setOptions({ ...options, rotateEveryMs: choice.ms })}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{choice.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>

          <Text style={styles.section}>Show in this widget</Text>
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
                {saving === item.key ? (
                  <ActivityIndicator color={palette.accent} />
                ) : item.key === current ? (
                  <Text style={styles.currentMark}>Showing</Text>
                ) : null}
              </Pressable>
            )}
          />
          <View style={styles.actions}>
            <Pressable style={styles.cancel} onPress={() => setResult('cancel')} disabled={saving !== null}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            {/* Reconfiguring only the caption or the interval: keep what it shows. */}
            {currentChoice && (
              <Pressable style={styles.save} onPress={() => void choose(currentChoice)} disabled={saving !== null}>
                <Text style={styles.saveText}>Save</Text>
              </Pressable>
            )}
          </View>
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
  actions: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.md },
  save: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: palette.accent,
  },
  saveText: { color: '#ffffff', fontSize: fontSize.md, fontWeight: '600' },
  section: { color: palette.textSecondary, fontSize: fontSize.sm, fontWeight: '600', marginBottom: spacing.sm },
  options: {
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: palette.surfaceRaised,
  },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  optionColumn: { gap: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceHover,
  },
  chipActive: { backgroundColor: palette.accent },
  chipText: { color: palette.textSecondary, fontSize: fontSize.sm, fontWeight: '500' },
  chipTextActive: { color: '#ffffff' },
  currentMark: { color: palette.accent, fontSize: fontSize.sm, fontWeight: '600' },
});
