import { StyleSheet, Text, View } from 'react-native';

/** Colours for people's initials, picked by name so someone keeps theirs. */
const COLOURS = ['#e8590c', '#2b8a3e', '#1971c2', '#c2255c', '#6741d9', '#0c8599', '#e67700', '#5c940d'];

function colourFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return COLOURS[Math.abs(hash) % COLOURS.length]!;
}

export function initialsOf(name: string | undefined | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0]![0]! + (parts.length > 1 ? parts[parts.length - 1]![0]! : '')).toUpperCase();
}

/** Someone's initials in a circle of their own colour. */
export function Avatar({ name, id, size = 32 }: { name: string | null | undefined; id?: string; size?: number }) {
  return (
    <View
      style={[
        styles.circle,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: colourFor(id ?? name ?? '') },
      ]}
      accessibilityLabel={name ?? undefined}
    >
      <Text style={[styles.text, { fontSize: Math.round(size * 0.4) }]}>{initialsOf(name)}</Text>
    </View>
  );
}

/** A few people's avatars overlapping, as in "shared with". */
export function AvatarStack({
  people,
  size = 24,
  max = 4,
  ring,
}: {
  people: { id: string; name: string }[];
  size?: number;
  max?: number;
  /** What it lies on, so each stands clear of the next; a faint edge without it. */
  ring?: string;
}) {
  const shown = people.slice(0, max);
  const edge = ring ? { borderColor: ring } : null;
  return (
    <View style={styles.stack}>
      {shown.map((person, index) => (
        <View key={person.id} style={[styles.ring, edge, { marginLeft: index === 0 ? 0 : -size / 3, borderRadius: size }]}>
          <Avatar name={person.name} id={person.id} size={size} />
        </View>
      ))}
      {people.length > max && (
        <View style={[styles.ring, edge, styles.more, { marginLeft: -size / 3, width: size + 4, height: size + 4, borderRadius: size }]}>
          <Text style={styles.moreText}>+{people.length - max}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  text: { color: '#fff', fontWeight: '700' },
  stack: { flexDirection: 'row', alignItems: 'center' },
  ring: { borderWidth: 2, borderColor: 'rgba(0,0,0,0.25)' },
  more: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#555' },
  moreText: { color: '#fff', fontSize: 10, fontWeight: '700' },
});
