import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../lib/api';
import { syncLedgerFromServer } from '../lib/backup';
import { showError, showToast } from '../lib/dialog';
import { announceChange } from '../lib/galleryChanges';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { unlock } from '../lib/unlocks';
import type { Album, AlbumPin } from '../types';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/** Which phone photos are locked has changed: every grid is told. */
async function locksChanged(): Promise<void> {
  await syncLedgerFromServer().catch(() => 0);
  announceChange({ locks: true });
}

/**
 * Locks an album with its owner's PIN (one for all the albums they lock), takes
 * the lock off, or changes the PIN. `forgotten`: over a locked album, by the
 * account's password instead; that is also how someone it is shared with chooses
 * a PIN of their own.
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
  const { palette, user } = useSession();
  const owned = album.ownerId === user?.id;
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [present, setPresent] = useState<AlbumPin | null>(null);
  useEffect(() => {
    api.albumPin().then(setPresent, (err: unknown) => {
      showError('Could not load your PIN settings', err);
      onClose();
    });
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [proof, setProof] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const hasPin = present?.length != null;
  // Locking with the PIN there is takes nothing more; choosing or changing one does.
  const choosing = album.locked === true || !hasPin;
  const byPin = hasPin && !forgotten;
  const mismatch = again !== '' && !password.startsWith(again);
  const ready =
    !busy && present !== null && (!choosing || (password.length >= 4 && password === again)) && (!album.locked || proof !== '');
  const mayRemove = !busy && (!forgotten || proof !== '');

  const field = (value: string, onChange: (text: string) => void, label: string, isPin: boolean) => (
    <TextInput
      value={value}
      onChangeText={(text) => onChange(isPin ? text.replace(/\D/g, '') : text)}
      keyboardType={isPin ? 'number-pad' : 'default'}
      maxLength={isPin ? 6 : 200}
      placeholder={label}
      accessibilityLabel={label}
      placeholderTextColor={palette.textTertiary}
      style={styles.input}
      secureTextEntry
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete={isPin ? 'off' : 'current-password'}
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
        return (
          <View style={styles.body}>
            <Text style={styles.title}>
              {album.needsPin ? 'Choose your PIN' : forgotten ? 'Forgot the PIN?' : album.locked ? 'Lock and PIN' : 'Lock this album'}
            </Text>
            <Text style={styles.hint}>
              {album.needsPin
                ? 'You open this album with a PIN of your own, the same one for all your locked albums. Enter the password you sign in with to choose it.'
                : forgotten
                ? `Choose a new one${owned ? ', or take the lock off,' : ''} with the password you sign in with. The new PIN is for all your locked albums.`
                : album.locked
                  ? 'A new PIN is for all your locked albums.'
                  : `Its photos only show in here, behind a PIN. They leave Photos, search, People, Places and memories, and public links to them stop working. ${
                      hasPin ? 'It opens with the same PIN as your other locked albums.' : 'One PIN opens all the albums you lock.'
                    }${
                      album.sharedWith.length > 0
                        ? ' The people in it open it with a PIN of their own, so you never have to share yours.'
                        : ''
                    }`}
            </Text>
            {album.locked && field(proof, setProof, byPin ? 'Your PIN now' : 'Your account password', byPin)}
            {choosing && field(password, setPassword, 'New PIN (4 to 6 digits)', true)}
            {choosing && field(again, setAgain, 'The same again', true)}
            {mismatch && <Text style={styles.error}>The two PINs are not the same.</Text>}
            <PressableScale
              style={[styles.button, !ready && styles.disabled]}
              disabled={!ready}
              onPress={() =>
                void run(
                  async () => {
                    if (!album.locked) {
                      unlock(album.id, await api.lockAlbum(album.id, hasPin ? undefined : password));
                      return;
                    }
                    await api.changeAlbumPin(password, byPin ? { currentPin: proof } : { accountPassword: proof });
                    unlock(album.id, await api.unlockAlbum(album.id, password));
                  },
                  album.needsPin ? 'PIN set for all your locked albums' : album.locked ? 'PIN changed for all your locked albums' : 'Album locked',
                )
              }
            >
              {busy || !present ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>{album.needsPin ? 'Set PIN and open' : album.locked ? 'Change PIN' : 'Lock album'}</Text>
              )}
            </PressableScale>
            {album.locked && owned && (
              <PressableScale
                style={[styles.button, styles.plain, !mayRemove && styles.disabled]}
                disabled={!mayRemove}
                onPress={() =>
                  void run(
                    () => api.unlockAlbumForGood(album.id, forgotten ? proof : undefined),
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
