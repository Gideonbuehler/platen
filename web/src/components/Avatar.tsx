import './Avatar.css';

/** Colours for people's initials, picked by id so someone keeps theirs; the phone app's, in step. */
const COLOURS = ['#e8590c', '#2b8a3e', '#1971c2', '#c2255c', '#6741d9', '#0c8599', '#e67700', '#5c940d'];

function colourFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return COLOURS[Math.abs(hash) % COLOURS.length]!;
}

function initialsOf(name: string | undefined | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0]![0]! + (parts.length > 1 ? parts[parts.length - 1]![0]! : '')).toUpperCase();
}

/** Someone's initials in a circle of their own colour. Their name is always written beside it. */
export function Avatar({ name, id, size = 32 }: { name: string | null | undefined; id?: string; size?: number }) {
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: colourFor(id ?? name ?? '') }}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  );
}

/** A few people's avatars, overlapping. */
export function AvatarStack({ people, size = 28, max = 3 }: { people: { id: string; name: string }[]; size?: number; max?: number }) {
  return (
    <span className="avatar-stack">
      {people.slice(0, max).map((person) => (
        <Avatar key={person.id} name={person.name} id={person.id} size={size} />
      ))}
    </span>
  );
}
