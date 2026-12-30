/**
 * Colour themes.
 *
 * The app is drawn in violet, and every other theme is that same drawing with
 * the violet turned to another hue. Turned in OKLCH, where a colour keeps how
 * light it looks, so text is as readable in one theme as in the next. Anything
 * that is not violet (white, red for danger, a photo's own colours) stays.
 *
 * The web app has the same in web/src/lib/tint.ts.
 */

/** What a theme is called when saved: one of these, or `hue-0` to `hue-359`. */
export const THEME_COLORS = [
  { key: 'violet', label: 'Violet', hue: null },
  { key: 'blue', label: 'Blue', hue: 255 },
  { key: 'teal', label: 'Teal', hue: 195 },
  { key: 'green', label: 'Green', hue: 150 },
  { key: 'gold', label: 'Gold', hue: 85 },
  { key: 'orange', label: 'Orange', hue: 50 },
  { key: 'red', label: 'Red', hue: 22 },
  { key: 'pink', label: 'Pink', hue: 350 },
  { key: 'graphite', label: 'Graphite', hue: null },
] as const;

export const DEFAULT_THEME = 'violet';
/** The violet everything is drawn in. */
export const VIOLET_HUE = 288;

/** The hue of a colour of one's own, or null for one of the above. */
export function customHue(theme: string): number | null {
  const match = /^hue-(\d{1,3})$/.exec(theme);
  return match && Number(match[1]) < 360 ? Number(match[1]) : null;
}

/** One this version knows, whatever was saved. */
export const knownTheme = (theme: string | null | undefined): string =>
  theme && (customHue(theme) !== null || THEME_COLORS.some(({ key }) => key === theme)) ? theme : DEFAULT_THEME;

interface Rgba {
  rgb: [number, number, number];
  /** As written, or null for a hex colour. */
  alpha: string | null;
}

function parse(color: string): Rgba | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const value = parseInt(hex[1]!, 16);
    return { rgb: [value >> 16, (value >> 8) & 255, value & 255], alpha: null };
  }
  const parts = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(color);
  return parts ? { rgb: [Number(parts[1]), Number(parts[2]), Number(parts[3])], alpha: parts[4]! } : null;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Lightness, chroma, and hue in degrees. */
function toOklch(rgb: Rgba['rgb']): [number, number, number] {
  const [r, g, b] = rgb.map((v) => toLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(a, bb),
    ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
  ];
}

/** Null when no screen can show it. */
function fromOklch(lightness: number, chroma: number, hue: number): Rgba['rgb'] | null {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  if (linear.some((v) => v < -0.0005 || v > 1.0005)) return null;
  return linear.map((v) => Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)) as Rgba['rgb'];
}

/** A colour of the violet drawing (`#rrggbb` or `rgba()`), as it is in `theme`. */
export function tint(color: string, theme: string): string {
  if (theme === DEFAULT_THEME) return color;
  const parsed = parse(color);
  if (!parsed) return color;
  const [lightness, chroma, hue] = toOklch(parsed.rgb);
  // Violet and its neighbours only; and nothing that is grey to the eye.
  if (chroma < 0.004 || hue < 265 || hue > 320) return color;

  const target = customHue(theme) ?? THEME_COLORS.find(({ key }) => key === theme)?.hue;
  const turned = target == null ? hue : (target + hue - VIOLET_HUE + 360) % 360;
  let strength = target == null ? chroma * 0.08 : chroma;
  let rgb = fromOklch(lightness, strength, turned);
  // As strong as a screen can show it, no lighter or darker for it.
  while (!rgb) {
    strength *= 0.96;
    rgb = fromOklch(lightness, strength, turned);
  }
  return parsed.alpha === null
    ? `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`
    : `rgba(${rgb.join(',')},${parsed.alpha})`;
}

/** Every colour of a palette, in `theme`. */
export const tintPalette = <T extends Record<string, string>>(palette: T, theme: string): T =>
  theme === DEFAULT_THEME
    ? palette
    : (Object.fromEntries(Object.entries(palette).map(([name, color]) => [name, tint(color, theme)])) as T);
