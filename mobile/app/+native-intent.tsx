import { routeForOpenedFile } from '../src/lib/openedFile';

/**
 * "Open with Platen": another app (Files, WhatsApp, Downloads…) hands over a
 * photo or video as a content:// or file:// address. Those are not routes, so
 * they go to a viewer instead of "page not found" (see openedFile.ts for
 * which). Everything else passes through untouched.
 *
 * The camera's thumbnail asks differently ("review", not "view"), which
 * arrives through the app's own module instead; see app/_layout.tsx.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (/^(content|file):\/\//i.test(path)) return routeForOpenedFile(path);
  } catch {
    // Never let a strange address crash the app on launch.
  }
  return path;
}
