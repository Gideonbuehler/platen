import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { PressableScale } from '../../src/components/PressableScale';
import { api, getServerUrl, normaliseServerUrl } from '../../src/lib/api';
import { showError } from '../../src/lib/dialog';
import { setPendingInvite } from '../../src/lib/pendingInvite';
import { useSession } from '../../src/lib/session';
import { fontSize, radius, spacing } from '../../src/lib/theme';
import type { InviteInfo } from '../../src/types';

/**
 * An invitation to a shared album, opened from the link someone texted
 * (platen://invite/<token>?server=…, by way of the server's web page).
 *
 * Signed in to that server: join, and land in the album. Signed out: sign in
 * or create an account first (the invitation lets a new person sign up), then
 * come back here to join. `auto` joins without asking, on the way back.
 */
export default function InviteScreen() {
  const { token, server, auto } = useLocalSearchParams<{ token: string; server?: string; auto?: string }>();
  const { palette, user } = useSession();
  const router = useRouter();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    void (async () => {
      const signedInTo = await getServerUrl();
      const target = server ? normaliseServerUrl(server) : signedInTo;
      setCurrent(signedInTo);
      setBase(target);
      try {
        setInfo(await api.inviteInfo(token, target ?? undefined));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'This invitation could not be opened.');
      }
    })();
  }, [token, server]);

  // Signed in to another server than the invitation's: joining needs that one.
  const elsewhere = !!user && !!base && !!current && base !== current;

  const join = useCallback(async () => {
    setJoining(true);
    try {
      const { albumId } = await api.acceptInvite(token);
      router.replace(`/album/${albumId}?tab=activity`);
    } catch (err) {
      setJoining(false);
      showError('Could not join the album', err);
    }
  }, [token, router]);

  useEffect(() => {
    if (auto && user && info && !elsewhere && !joining) void join();
  }, [auto, user, info, elsewhere, joining, join]);

  const signInFirst = () => {
    setPendingInvite(token);
    router.push(`/login?invite=${encodeURIComponent(token)}${base ? `&server=${encodeURIComponent(base)}` : ''}`);
  };

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: 'Invitation' }} />
      {error ? (
        <View style={styles.card}>
          <Ionicons name="link-outline" size={36} color={palette.textTertiary} />
          <Text style={styles.message}>{error}</Text>
        </View>
      ) : !info ? (
        <ActivityIndicator color={palette.accent} />
      ) : (
        <View style={styles.card}>
          <View style={styles.cover}>
            {info.hasCover && base ? (
              <Image
                source={{ uri: `${base}/api/invites/${encodeURIComponent(token)}/cover` }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={200}
              />
            ) : (
              <Ionicons name="images-outline" size={40} color={palette.textTertiary} />
            )}
          </View>
          <Text style={styles.invitedBy}>{info.invitedBy} invited you to</Text>
          <Text style={styles.album} numberOfLines={2}>
            {info.albumName}
          </Text>
          <Text style={styles.detail}>
            {info.assetCount} {info.assetCount === 1 ? 'photo' : 'photos'} ·{' '}
            {info.canEdit ? 'You can add your own' : 'You can look, comment and react'}
          </Text>

          {elsewhere ? (
            <Text style={styles.message}>
              This invitation is for {base?.replace(/^https?:\/\//, '')}, and you are signed in to{' '}
              {current?.replace(/^https?:\/\//, '')}. Sign out and sign in there to join.
            </Text>
          ) : user ? (
            <PressableScale style={styles.button} onPress={() => void join()} disabled={joining}>
              {joining ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>Join album</Text>
              )}
            </PressableScale>
          ) : (
            <PressableScale style={styles.button} onPress={signInFirst}>
              <Text style={styles.buttonText}>Sign in or create an account to join</Text>
            </PressableScale>
          )}
        </View>
      )}
    </View>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: p.surfaceBase },
    card: {
      width: '100%',
      maxWidth: 420,
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.xl,
      borderRadius: radius.xl,
      backgroundColor: p.surfaceRaised,
    },
    cover: {
      width: 120,
      height: 120,
      marginBottom: spacing.sm,
      borderRadius: radius.lg,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.surfaceHover,
    },
    invitedBy: { fontSize: fontSize.sm, color: p.textSecondary },
    album: { fontSize: 24, fontWeight: '700', color: p.textPrimary, textAlign: 'center' },
    detail: { fontSize: fontSize.sm, color: p.textTertiary, textAlign: 'center' },
    message: { fontSize: fontSize.sm, color: p.textSecondary, textAlign: 'center', lineHeight: 20, marginTop: spacing.sm },
    button: {
      alignSelf: 'stretch',
      height: 48,
      marginTop: spacing.lg,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accent,
    },
    buttonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
