import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api } from '../src/lib/api';
import { useSession } from '../src/lib/session';
import { describeValue, fromDisplay, toDisplay } from '../src/lib/settingValues';
import { fontSize, radius, spacing } from '../src/lib/theme';
import type { ServerSetting, ServerSettingValue, ServerSettingsResponse } from '../src/types';

type Draft = Record<string, string | boolean>;

/**
 * Admin-only editor for the server's settings.
 *
 * The server describes every setting, so this screen renders what it is sent
 * rather than knowing any of them. Same behaviour as the web Settings page:
 * edits collect into a draft, and Save sends them as one batch the server
 * either accepts whole or rejects.
 */
export default function ServerSettingsScreen() {
  const { palette, user } = useSession();
  const styles = makeStyles(palette);

  const [data, setData] = useState<ServerSettingsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const [showFixed, setShowFixed] = useState(false);

  const initial = useMemo<Draft>(() => {
    const next: Draft = {};
    for (const setting of data?.settings ?? []) next[setting.key] = toDisplay(setting, setting.value);
    return next;
  }, [data]);

  useEffect(() => setDraft(initial), [initial]);

  const load = useCallback(async () => {
    try {
      setData(await api.serverSettings());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load settings.');
    }
  }, []);

  useEffect(() => {
    if (user?.isAdmin) void load();
  }, [load, user?.isAdmin]);

  const groups = useMemo(() => {
    const byGroup = new Map<string, ServerSetting[]>();
    for (const setting of data?.settings ?? []) {
      byGroup.set(setting.group, [...(byGroup.get(setting.group) ?? []), setting]);
    }
    return [...byGroup.entries()];
  }, [data]);

  const errors: Record<string, string> = {};
  const changes: Record<string, ServerSettingValue> = {};
  for (const setting of data?.settings ?? []) {
    const shown = draft[setting.key];
    if (shown === undefined || shown === initial[setting.key]) continue;
    const parsed = fromDisplay(setting, shown);
    if ('error' in parsed) errors[setting.key] = parsed.error;
    else changes[setting.key] = parsed.value;
  }
  const changeCount = Object.keys(changes).length + Object.keys(errors).length;
  const hasErrors = Object.keys(errors).length > 0;

  const save = async () => {
    setSaving(true);
    try {
      const result = await api.updateServerSettings(changes);
      setData(result);
      if (result.settings.some((s) => s.pendingRestart)) {
        Alert.alert('Saved', 'Some changes take effect after the container restarts.');
      }
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  if (!user?.isAdmin) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>Only an administrator can change server settings.</Text>
      </View>
    );
  }

  if (!data) {
    return (
      <View style={styles.center}>
        {loadError ? (
          <>
            <Text style={styles.muted}>{loadError}</Text>
            <Pressable style={styles.retry} onPress={() => void load()}>
              <Text style={styles.link}>Try again</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={palette.accent} />
        )}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>
          These override the container&apos;s environment variables and are kept in the database,
          so they survive updates. Reset a setting to go back to the container&apos;s value.
        </Text>

        {groups.map(([group, settings]) => (
          <View key={group} style={styles.card}>
            <Text style={styles.sectionLabel}>{group}</Text>

            {settings.map((setting, index) => {
              const shown = draft[setting.key] ?? initial[setting.key]!;
              const atContainerValue = shown === toDisplay(setting, setting.containerValue);

              return (
                <View key={setting.key}>
                  {index > 0 && <View style={styles.divider} />}

                  <View style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={styles.rowTitle}>{setting.label}</Text>
                      <View style={styles.badges}>
                        {setting.overridden && <Text style={styles.badge}>Custom</Text>}
                        {setting.pendingRestart && (
                          <Text style={[styles.badge, styles.badgeWarning]}>Restart to apply</Text>
                        )}
                        {setting.restartRequired && !setting.pendingRestart && (
                          <Text style={styles.note}>needs restart</Text>
                        )}
                      </View>
                    </View>

                    {setting.type === 'boolean' && (
                      <Switch
                        value={shown === true}
                        onValueChange={(value) => setDraft({ ...draft, [setting.key]: value })}
                        trackColor={{ true: palette.accent, false: palette.surfaceHover }}
                        thumbColor="#fff"
                      />
                    )}
                  </View>

                  <Text style={styles.description}>{setting.description}</Text>

                  {setting.type !== 'boolean' && (
                    <View style={styles.inputRow}>
                      <TextInput
                        style={[styles.input, errors[setting.key] ? styles.inputError : null]}
                        value={String(shown)}
                        placeholder={setting.placeholder}
                        placeholderTextColor={palette.textTertiary}
                        onChangeText={(text) => setDraft({ ...draft, [setting.key]: text })}
                        keyboardType={setting.type === 'number' ? 'decimal-pad' : 'url'}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      {setting.unit && <Text style={styles.unit}>{setting.unit}</Text>}
                    </View>
                  )}
                  {errors[setting.key] && <Text style={styles.error}>{errors[setting.key]}</Text>}

                  <View style={styles.metaRow}>
                    <Text style={styles.meta}>
                      Container: {describeValue(setting, setting.containerValue)}
                    </Text>
                    {!atContainerValue && (
                      <Pressable
                        hitSlop={8}
                        onPress={() =>
                          setDraft({
                            ...draft,
                            [setting.key]: toDisplay(setting, setting.containerValue),
                          })
                        }
                      >
                        <Text style={styles.link}>Reset</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        ))}

        <Pressable style={styles.card} onPress={() => setShowFixed(!showFixed)}>
          <Text style={styles.rowTitle}>Container settings</Text>
          <Text style={styles.description}>
            Paths, the port and secrets are set on the container itself. {showFixed ? 'Tap to hide.' : 'Tap to show.'}
          </Text>
          {showFixed &&
            data.fixed.map((item) => (
              <View key={item.key} style={styles.fixedItem}>
                <Text style={styles.meta}>{item.label}</Text>
                <Text style={styles.fixedValue} selectable>
                  {item.value}
                </Text>
                <Text style={styles.description}>{item.description}</Text>
              </View>
            ))}
        </Pressable>
      </ScrollView>

      {changeCount > 0 && (
        <View style={styles.footer}>
          <Pressable style={[styles.button, styles.buttonSecondary]} onPress={() => setDraft(initial)}>
            <Text style={styles.buttonSecondaryText}>Discard</Text>
          </Pressable>
          <Pressable
            style={[styles.button, styles.buttonPrimary, (hasErrors || saving) && styles.buttonDisabled]}
            disabled={hasErrors || saving}
            onPress={() => void save()}
          >
            <Text style={styles.buttonText}>
              {saving ? 'Saving…' : `Save ${changeCount} change${changeCount === 1 ? '' : 's'}`}
            </Text>
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: p.surfaceBase },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
      backgroundColor: p.surfaceBase,
    },
    content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl * 3 },
    intro: { fontSize: fontSize.xs, color: p.textSecondary, lineHeight: 17 },
    card: {
      padding: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      borderWidth: 1,
      borderColor: p.borderSubtle,
      gap: spacing.xs,
    },
    sectionLabel: {
      marginBottom: spacing.xs,
      fontSize: fontSize.xs,
      fontWeight: '600',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: p.textTertiary,
    },
    divider: { height: 1, marginVertical: spacing.md, backgroundColor: p.borderSubtle },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    rowText: { flex: 1, gap: spacing.xs },
    rowTitle: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    badge: {
      overflow: 'hidden',
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: radius.full,
      backgroundColor: p.accentMuted,
      color: p.accent,
      fontSize: fontSize.xs,
      fontWeight: '600',
    },
    badgeWarning: { backgroundColor: p.warningMuted, color: p.warning },
    note: { fontSize: fontSize.xs, color: p.textTertiary },
    description: { marginTop: spacing.xs, fontSize: fontSize.xs, color: p.textSecondary, lineHeight: 17 },
    inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
    input: {
      flex: 1,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: p.borderDefault,
      backgroundColor: p.surfaceBase,
      color: p.textPrimary,
      fontSize: fontSize.sm,
    },
    inputError: { borderColor: p.danger },
    unit: { minWidth: 48, fontSize: fontSize.xs, color: p.textTertiary },
    error: { marginTop: spacing.xs, fontSize: fontSize.xs, color: p.danger },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.xs,
    },
    meta: { flexShrink: 1, fontSize: fontSize.xs, color: p.textTertiary },
    link: { fontSize: fontSize.xs, fontWeight: '600', color: p.accent },
    retry: { marginTop: spacing.md },
    muted: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center' },
    fixedItem: { marginTop: spacing.md, gap: 2 },
    fixedValue: {
      fontSize: fontSize.sm,
      color: p.textPrimary,
      fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    },
    footer: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      gap: spacing.sm,
      padding: spacing.lg,
      paddingBottom: spacing.xl,
      backgroundColor: p.surfaceRaised,
      borderTopWidth: 1,
      borderTopColor: p.borderSubtle,
    },
    button: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: spacing.md,
      borderRadius: radius.md,
    },
    buttonPrimary: { flex: 2, backgroundColor: p.accent },
    buttonDisabled: { opacity: 0.5 },
    buttonText: { fontSize: fontSize.md, fontWeight: '600', color: p.accentContrast },
    buttonSecondary: { backgroundColor: p.surfaceHover },
    buttonSecondaryText: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
  });
