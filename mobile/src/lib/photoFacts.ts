import type { AssetExif } from '../types';

/** The camera's own wall clock, matching the web client. */
export function captureWallClock(takenAt: string, offset: string | null): Date {
  const instant = new Date(takenAt);
  if (!offset) return instant;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (!match) return instant;
  const sign = match[1] === '-' ? -1 : 1;
  return new Date(instant.getTime() + sign * (Number(match[2]) * 60 + Number(match[3])) * 60_000);
}

/** "Lisbon, Portugal"; Singapore is its own city, and is said once. */
export function placeLine({ city, state, country }: AssetExif): string {
  return [...new Set([city, state, country])].filter(Boolean).join(', ');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
