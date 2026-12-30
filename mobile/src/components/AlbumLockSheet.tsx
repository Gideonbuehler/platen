import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../lib/api';
import { syncLedgerFromServer } from '../lib/backup';
import { showError, showToast } from '../lib/dialog';
import { announceChange } from '../lib/galleryChanges';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { unlock } from '../lib/unlocks';
import type { Album } from '../types';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/** Which phone photos are locked has changed: every grid is told. */
async function locksChanged(): Promise<void> {
  await syncLedgerFromServer().catch(() => 0);
  announceChange({ locks: true });
}

/**
 * Sets, changes or takes off an album's password. `forgotten`: over a locked
 * album, by the account's password instead.
 */
export function AlbumLockSheet({
  album,
  forgotten = false,
  onChanged,
  onClose,
}: {
  album: Album;
  forgotten?: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = !busy && (!forgotten || account !== '');
  const mismatch = again !== '' && !password.startsWith(again);
  const ready = allowed && password.length >= 4 && password === again;

  const field = (value: string, onChange: (text: string) => void, label: string, isNew: boolean) => (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder={label}
      accessibilityLabel={label}
      placeholderTextColor={palette.textTertiary}
      style={styles.input}
      secureTextEntry
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete={isNew ? 'off' : 'current-password'}
    />
  );

  return (
    <Sheet onClosed={onClose}>
      {(close) => {
        const run = async (action: () => Promise<void>, done: string) => {
          setBusy(true);
          try {
            await action();
            onChanged();
            void locksChanged();
            const say = () => showToast(done, { tone: 'success', icon: 'lock-closed-outline' });
            // From the lock screen, the album takes this sheet's place at once.
            if (forgotten) say();
            else close(say);
          } catch (err) {
            showError('Could not change the lock', err);
            setBusy(false);
          }
        };
        const accountPassword = forgotten ? account : undefined;
        return (
          <View style={styles.body}>
            <Text style={styles.title}>
              {forgotten ? 'Forgot the password?' : album.locked ? 'Change the password' : 'Lock with a password'}
            </Text>
            <Text style={styles.hint}>
              {forgotten
                ? 'Choose a new one, or take the lock off, with the password you sign in with.'
                : `Its photos only show in here, for whoever knows the password. They leave Photos, search, People, Places and memories, and public links to them stop working.${
                    album.sharedWith.length > 0 ? ' The people in it need the password too: tell them yourself.' : ''
                  }`}
            </Text>
            {forgotten && field(account, setAccount, 'Your account password', false)}
            {field(password, setPassword, 'New album password', true)}
            {field(again, setAgain, 'The same again', true)}
            {mismatch && <Text style={styles.error}>The two passwords are not the same.</Text>}
            <PressableScale
              style={[styles.button, !ready && styles.disabled]}
              disabled={!ready}
              onPress={() =>
                void run(
                  async () => unlock(album.id, await api.lockAlbum(album.id, password, accountPassword)),
                  album.locked ? 'Password changed' : 'Album locked',
                )
              }
            >
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>{album.locked ? 'Change password' : 'Lock album'}</Text>
              )}
            </PressableScale>
            {album.locked && (
              <PressableScale
                style={[styles.button, styles.plain, !allowed && styles.disabled]}
                disabled={!allowed}
                onPress={() =>
                  void run(
                    () => api.unlockAlbumForGood(album.id, accountPassword),
                    'Lock removed: its photos show in Photos again',
                  )
                }
              >
                <Text style={styles.plainText}>Remove the lock</Text>
              </PressableScale>
            )}
          </View>
        );
      }}
    </Sheet>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
    title: { fontSize: fontSize.lg, fontWeight: '600', color: p.textPrimary },
    hint: { fontSize: fontSize.sm, color: p.textSecondary, lineHeight: 20 },
    input: {
      height: 48,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
    },
    error: { fontSize: fontSize.sm, color: p.danger },
    button: {
      height: 48,
      borderRadius: radius.lg,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accentStrong,
    },
    plain: { backgroundColor: p.chip },
    disabled: { opacity: 0.4 },
    buttonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
    plainText: { color: p.textPrimary, fontWeight: '600', fontSize: fontSize.md },
  });
