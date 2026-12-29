/** What to call this browser on a person's other devices: "Safari on iPhone". */
export function deviceName(userAgent: string, touchPoints = 0): string {
  const system = /iPhone/.test(userAgent)
    ? 'iPhone'
    : // An iPad says it is a Mac; only the touch screen gives it away.
      /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Macintosh/.test(userAgent)
            ? 'Mac'
            : /CrOS/.test(userAgent)
              ? 'Chromebook'
              : /Linux/.test(userAgent)
                ? 'Linux'
                : 'another device';
  const browser = /PlatenDesktop/.test(userAgent)
    ? 'Platen'
    : /Edg/.test(userAgent)
      ? 'Edge'
      : /OPR|Opera/.test(userAgent)
        ? 'Opera'
        : /Firefox|FxiOS/.test(userAgent)
          ? 'Firefox'
          : /Chrome|CriOS/.test(userAgent)
            ? 'Chrome'
            : /Safari/.test(userAgent)
              ? 'Safari'
              : 'Browser';
  return `${browser} on ${system}`;
}
