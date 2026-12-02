import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { showError } from '../lib/dialog';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';

/** A few ways to start, for when nothing comes to mind. */
const STARTERS = ['📸 ', '❤️ ', '😂 ', '🎉 ', 'Look at this: '];

/**
 * The last step of adding photos to a shared album: something to say with
 * them, shown with them in the album's feed and on each photo. Optional.
 */
export function CaptionSheet({
  albumName,
  count,
  onSubmit,
  onClose,
}: {
  albumName: string;
  count: number;
  /** Resolves once added; the sheet closes then. */
  onSubmit: (caption: string) => Promise<void>;
  onClose: () => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Sheet onClosed={onClose}>
      {(close) => {
        const submit = async () => {
          if (busy) return;
          setBusy(true);
          try {
            await onSubmit(caption.trim());
            close();
          } catch (err) {
            showError('Could not add them', err);
            setBusy(false);
          }
        };
        return (
          <View style={styles.body}>
            <Text style={styles.title}>
              Add {count === 1 ? 'a photo' : `${count} photos`} to {albumName}
            </Text>
            <TextInput
              value={caption}
              onChangeText={setCaption}
              placeholder="Say something with them… (optional)"
              placeholderTextColor={palette.textTertiary}
              style={styles.input}
              multiline
              maxLength={2000}
              autoFocus
            />
            {caption.length === 0 && (
              <View style={styles.starters}>
                {STARTERS.map((starter) => (
                  <PressableScale key={starter} style={styles.starter} onPress={() => setCaption(starter)}>
                    <Text style={styles.starterText}>{starter.trim()}</Text>
                  </PressableScale>
                ))}
              </View>
            )}
            <PressableScale style={[styles.button, busy && styles.disabled]} onPress={() => void submit()} disabled={busy}>
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>{caption.trim() ? 'Add with caption' : 'Add'}</Text>
              )}
            </PressableScale>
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
    input: {
      minHeight: 80,
      maxHeight: 160,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: p.surfaceRaised,
      color: p.textPrimary,
      fontSize: fontSize.md,
      textAlignVertical: 'top',
    },
    starters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    starter: {
      height: 32,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      justifyContent: 'center',
      backgroundColor: p.surfaceRaised,
    },
    starterText: { fontSize: fontSize.sm, color: p.textSecondary },
    button: {
      height: 46,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: p.accent,
    },
    disabled: { opacity: 0.5 },
    buttonText: { color: '#fff', fontWeight: '600', fontSize: fontSize.md },
  });
