import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { showError } from '../lib/dialog';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/** Asks for one line of text, such as an album's new name. */
export function PromptSheet({
  title,
  message,
  secret,
  initial = '',
  placeholder,
  confirmLabel,
  errorTitle,
  onSubmit,
  onClose,
}: {
  title: string;
  message?: string;
  /** What is typed is hidden; a PIN gets the number keys. */
  secret?: 'pin' | 'password';
  initial?: string;
  placeholder?: string;
  confirmLabel: string;
  /** Shown above the error if `onSubmit` fails. */
  errorTitle: string;
  /** Resolves once done; the sheet closes then. */
  onSubmit: (value: string) => Promise<void>;
  onClose: () => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const ready = value.trim().length > 0 && value.trim() !== initial.trim() && !busy;

  return (
    <Sheet onClosed={onClose}>
      {(close) => {
        const submit = async () => {
          if (!ready) return;
          setBusy(true);
          try {
            await onSubmit(value.trim());
            close();
          } catch (err) {
            showError(errorTitle, err);
            setBusy(false);
          }
        };
        return (
          <View style={styles.body}>
            <Text style={styles.title}>{title}</Text>
            {message && <Text style={styles.message}>{message}</Text>}
            <View style={styles.row}>
              <TextInput
                value={value}
                onChangeText={setValue}
                placeholder={placeholder}
                placeholderTextColor={palette.textTertiary}
                style={styles.input}
                secureTextEntry={secret !== undefined}
                keyboardType={secret === 'pin' ? 'number-pad' : 'default'}
                autoCapitalize={secret ? 'none' : undefined}
                autoFocus
                selectTextOnFocus
                returnKeyType="done"
                onSubmitEditing={submit}
              />
              <PressableScale onPress={submit} disabled={!ready} style={[styles.button, !ready && styles.disabled]}>
                {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.buttonText}>{confirmLabel}</Text>}
              </PressableScale>
            </View>
          </View>
        );
      }}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
    title: { fontSize: fontSize.md, fontWeight: '600', color: p.textPrimary },
    message: { fontSize: fontSize.sm, color: p.textSecondary, lineHeight: 20 },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    input: {
      flex: 1,
      height: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    button: {
      height: 44,
      minWidth: 76,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    disabled: { opacity: 0.4 },
    buttonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
