// Kept free of React Native imports so it runs under plain Node in tests.

/** Normalises what people type: adds a scheme, strips a trailing slash. */
export function normaliseServerUrl(input: string): string {
  let url = input.trim();
  if (!url) return url;
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url.replace(/\/+$/, '');
}

/**
 * Where a share link should point: the server's public address, unless it is
 * still the default (localhost), which nobody else could open; then the
 * address this phone uses.
 */
export function shareBase(publicUrl: string | undefined, serverUrl: string): string {
  const usable = publicUrl && !/^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(publicUrl);
  return (usable ? publicUrl : serverUrl).replace(/\/+$/, '');
}
