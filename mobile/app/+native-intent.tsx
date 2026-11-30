/**
 * "Open with Platen": another app (Files, WhatsApp, Downloads…) hands over a
 * photo or video as a content:// or file:// address. Those are not routes, so
 * they go to the viewer for outside files instead of "page not found".
 * Everything else passes through untouched.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (/^(content|file):\/\//i.test(path)) return `/open?uri=${encodeURIComponent(path)}`;
  } catch {
    // Never let a strange address crash the app on launch.
  }
  return path;
}
