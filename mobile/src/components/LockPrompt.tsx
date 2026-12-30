import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { unlock } from '../lib/unlocks';
import { PressableScale } from './PressableScale';

/** Asks for the password of a locked album, or of the secure folder. */
export function LockPrompt({
  scope,
  title,
  hint,
  label,
  account = false,
  pinLength,
  onChoose,
  open,
  children,
}: {
  scope: string;
  title: string;
  hint: string;
  label: string;
  /** It is the account's password, which the phone may fill in. */
  account?: boolean;
  /** A PIN of this many digits: opens by itself once they are typed. */
  pinLength?: number | null;
  /** They have no PIN to type yet: a button to choose one takes the field's place. */
  onChoose?: () => void;
  open: (password: string) => Promise<{ token: string; expiresIn: number }>;
  children?: ReactNode;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (typed = password) => {
    if (!typed || busy) return;
    setBusy(true);
    setError(null);
    try {
      unlock(scope, await open(typed));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open it.');
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.badge}>
        <Ionicons name="lock-closed" size={30} color={palette.accentText} />
      </View>
      <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
        {title}
      </Text>
      <Text style={styles.hint}>{hint}</Text>
      {onChoose ? (
        <PressableScale style={styles.button} onPress={onChoose}>
          <Text style={styles.buttonText}>Choose your PIN</Text>
        </PressableScale>
      ) : (
        <>
          <TextInput
            value={password}
            onChangeText={(text) => {
              if (busy) return;
              const typed = pinLength ? text.replace(/\D/g, '') : text;
              setPassword(typed);
              if (typed.length === pinLength) void submit(typed);
            }}
            placeholder={label}
            accessibilityLabel={label}
            placeholderTextColor={palette.textTertiary}
            style={styles.input}
            secureTextEntry
            keyboardType={pinLength ? 'number-pad' : 'default'}
            maxLength={pinLength ?? undefined}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={account ? 'current-password' : 'off'}
            textContentType={account ? 'password' : 'oneTimeCode'}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            autoFocus
          />
          {error && (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </Text>
          )}
          <PressableScale
            style={[styles.button, (!password || busy) && styles.disabled]}
            disabled={!password || busy}
            onPress={() => void submit()}
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Open</Text>}
          </PressableScale>
        </>
      )}
      {children}
    </KeyboardAvoidingView>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
    badge: {
      width: 72,
      height: 72,
      borderRadius: 36,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.chip,
    },
    title: { fontSize: 26, fontWeight: '600', letterSpacing: -0.6, color: p.textPrimary, textAlign: 'center' },
    hint: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center', lineHeight: 20 },
    input: {
      alignSelf: 'stretch',
      height: 50,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    error: { fontSize: fontSize.sm, color: p.danger, textAlign: 'center' },
    button: {
      alignSelf: 'stretch',
      height: 50,
      borderRadius: radius.lg,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentStrong,
    },
    disabled: { opacity: 0.4 },
    buttonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
