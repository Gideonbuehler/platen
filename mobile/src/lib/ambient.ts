import { dark } from './theme';

/**
 * The viewer's ambient look: its background glow and accent take on the
 * colour of the photo being viewed, subtly enough never to compete with it.
 *
 * The server measures each photo's dominant colour from its thumbnail
 * (`Asset.dominantColor`, greys included). Everything about how that becomes
 * a tint lives here, pure, so it can be tested:
 *
 * - The glow is the colour pushed very dark and muted, at most ~10% lightness
 *   and modest saturation. It is drawn from the edges of the screen inwards
 *   (components/AmbientBackdrop), so the area around a photo stays near black
 *   and the photo's own colours read as they are.
 * - The accent keeps the colour's hue at 55–70% lightness, lighter still if
 *   that is what it takes to stay legible on the dark glass of the controls.
 * - A grey, black-and-white or nearly colourless photo has no colour to give:
 *   it gets the default accent and a black background.
 *
 * About contrast: one colour cannot be 4.5:1 against both white and the dark
 * glass (the best any colour manages against both is about 4.3:1). The
 * accent is drawn *on* the glass (the favourite heart, the seek bar), so it
 * is held to 4.5:1 against the glass; text drawn on the accent (the comment
 * badge) takes white or near-black, whichever passes (`onAccent`).
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Hsl {
  /** Degrees, 0–360. */
  h: number;
  /** 0–1. */
  s: number;
  /** 0–1. */
  l: number;
}

export interface Ambient {
  /** The background glow, very dark; null for none (plain black). */
  glow: string | null;
  /** In place of the palette's accent, across the viewer's controls. */
  accent: string;
  /** Text or marks drawn on the accent. */
  onAccent: string;
}

/** Below this spread between a colour's strongest and weakest channel (of 1), it counts as grey. */
export const NEUTRAL_CHROMA = 0.1;
/** The glow is never lighter than this (HSL lightness). */
export const GLOW_MAX_LIGHTNESS = 0.1;
/** Nor more saturated than this. */
export const GLOW_MAX_SATURATION = 0.4;
export const ACCENT_MIN_LIGHTNESS = 0.55;
export const ACCENT_MAX_LIGHTNESS = 0.7;
/** The accent's saturation is kept in this range: enough to read as a colour, never neon. */
export const ACCENT_MIN_SATURATION = 0.35;
export const ACCENT_MAX_SATURATION = 0.8;
/** WCAG AA for normal text. */
export const MIN_CONTRAST = 4.5;
/**
 * The controls' glass as it typically looks: the bar's tint, rgba(24,24,30,0.88),
 * over a mid-tone photo. Over black it is darker still, which only helps.
 */
export const GLASS = '#26262c';
/** How long the glow takes to cross-fade when the photo changes other than by a swipe. */
export const AMBIENT_FADE_MS = 500;

const ON_ACCENT_DARK = dark.textInverse;

export const DEFAULT_AMBIENT: Ambient = {
  glow: null,
  accent: dark.accent,
  onAccent: textOn(dark.accent),
};

// ---- Colour conversions -----------------------------------------------------

/** '#rgb' or '#rrggbb' (either case, '#' optional); null for anything else. */
export function parseHex(hex: string | null | undefined): Rgb | null {
  if (typeof hex !== 'string') return null;
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  let digits = match[1]!;
  if (digits.length === 3) digits = [...digits].map((d) => d + d).join('');
  const value = parseInt(digits, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  const channel = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r1 + m) * 255, g: (g1 + m) * 255, b: (b1 + m) * 255 };
}

/** HSL lightness (0–1) and saturation (0–1) of a hex colour, for checks and tests. */
export function lightnessOf(hex: string): number {
  const rgb = parseHex(hex);
  return rgb ? rgbToHsl(rgb).l : 0;
}
export function saturationOf(hex: string): number {
  const rgb = parseHex(hex);
  return rgb ? rgbToHsl(rgb).s : 0;
}
export function hueOf(hex: string): number {
  const rgb = parseHex(hex);
  return rgb ? rgbToHsl(rgb).h : 0;
}

/** WCAG relative luminance. */
export function luminance({ r, g, b }: Rgb): number {
  const linear = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio between two hex colours, 1–21. */
export function contrast(a: string, b: string): number {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return 1;
  const la = luminance(ra);
  const lb = luminance(rb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// ---- From a photo's colour to the viewer's ------------------------------------

/** Grey, black, white, or so close to one that a tint would be a guess. */
export function isNeutral({ r, g, b }: Rgb): boolean {
  return (Math.max(r, g, b) - Math.min(r, g, b)) / 255 < NEUTRAL_CHROMA;
}

/** The background glow for a colour: its hue, very dark and muted. */
export function glowFor(rgb: Rgb): string {
  const { h, s, l } = rgbToHsl(rgb);
  return toHex(
    hslToRgb({ h, s: Math.min(s, GLOW_MAX_SATURATION), l: Math.min(l, GLOW_MAX_LIGHTNESS) }),
  );
}

/** The accent for a colour: its hue at 55–70% lightness, lighter if the glass needs it. */
export function accentFor(rgb: Rgb): string {
  const { h, s, l } = rgbToHsl(rgb);
  const saturation = Math.min(ACCENT_MAX_SATURATION, Math.max(ACCENT_MIN_SATURATION, s));
  let lightness = Math.min(ACCENT_MAX_LIGHTNESS, Math.max(ACCENT_MIN_LIGHTNESS, l));
  let accent = toHex(hslToRgb({ h, s: saturation, l: lightness }));
  // Blues and violets are dark for their lightness: raise it until the glass
  // contrast holds (white, at the far end, always does).
  while (contrast(accent, GLASS) < MIN_CONTRAST && lightness < 1) {
    lightness = Math.min(1, lightness + 0.01);
    accent = toHex(hslToRgb({ h, s: saturation, l: lightness }));
  }
  return accent;
}

/** White when it reads on `background`, otherwise whichever of white and near-black reads better. */
export function textOn(background: string): string {
  const onWhite = contrast('#ffffff', background);
  if (onWhite >= MIN_CONTRAST) return '#ffffff';
  return contrast(ON_ACCENT_DARK, background) > onWhite ? ON_ACCENT_DARK : '#ffffff';
}

/** The viewer's look for a photo of this dominant colour (null or unknown: the default). */
export function ambientFor(dominantColor: string | null | undefined): Ambient {
  const rgb = parseHex(dominantColor);
  if (!rgb || isNeutral(rgb)) return DEFAULT_AMBIENT;
  const accent = accentFor(rgb);
  return { glow: glowFor(rgb), accent, onAccent: textOn(accent) };
}

// ---- Blending the glow between pages --------------------------------------------

/**
 * Each page's glow is the same edge mask tinted its colour, layered by page
 * order, so blending two pages is one layer fading over another. Faded
 * linearly, the lower layer shows through the upper one wherever the mask is
 * part-transparent, and the glow dips mid-blend. Easing the lower layer out
 * by (1 - t) / (1 - K·t) makes the mix exact where the mask is at K, and
 * within about 10% of it at full and half strength.
 */
const MASK_REFERENCE = 0.75;
const BLEND_STEPS = [0, 0.25, 0.5, 0.75, 1];

/** The opacity of the lower of two layers when the upper is at `t`. */
export function lowerOpacity(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return (1 - clamped) / (1 - MASK_REFERENCE * clamped);
}

/** Lower layer fading out as the upper fades in from 0 to 1, as an interpolation. */
export const LEAVING_CURVE = {
  inputRange: BLEND_STEPS,
  outputRange: BLEND_STEPS.map(lowerOpacity),
};

/**
 * Page `index`'s glow opacity by the pager's offset in pixels: rising as the
 * page slides in from the left neighbour's position (it is drawn above that
 * one), easing out as the next page slides over it.
 */
export function glowPaneCurve(index: number, pageWidth: number): { inputRange: number[]; outputRange: number[] } {
  const at = index * pageWidth;
  return {
    inputRange: [at - pageWidth, ...BLEND_STEPS.map((t) => at + t * pageWidth)],
    outputRange: [0, ...BLEND_STEPS.map(lowerOpacity)],
  };
}

/** Piecewise-linear interpolation, clamped, as Animated does it. For tests. */
export function interpolate(value: number, { inputRange, outputRange }: { inputRange: number[]; outputRange: number[] }): number {
  if (value <= inputRange[0]!) return outputRange[0]!;
  for (let i = 1; i < inputRange.length; i++) {
    if (value <= inputRange[i]!) {
      const span = inputRange[i]! - inputRange[i - 1]!;
      const t = span === 0 ? 1 : (value - inputRange[i - 1]!) / span;
      return outputRange[i - 1]! + t * (outputRange[i]! - outputRange[i - 1]!);
    }
  }
  return outputRange[outputRange.length - 1]!;
}

// ---- Which glow layers are drawn ------------------------------------------------

/** A page near the current one, and its glow. */
export interface GlowPage {
  index: number;
  id: string;
  glow: string | null;
}

export interface GlowPane {
  /** Changes whenever the layer has to be rebuilt: another page, place or colour. */
  key: string;
  index: number;
  glow: string;
  /** Fades in from nothing when it first appears, rather than showing at once. */
  fadeIn: boolean;
}

export interface BackdropFrame {
  /** Every page drawn last time, coloured or not, to tell a swipe from a jump. */
  pageKeys: readonly string[];
  /** The current page's key and glow. */
  current: { key: string; glow: string | null } | null;
  panes: readonly GlowPane[];
  /** The glow being faded out under a new one that is fading in. */
  leaving: { key: string; glow: string } | null;
  /** Counts transitions, for unique keys. */
  seq: number;
}

function pageKey(page: GlowPage): string {
  return `${page.index}:${page.id}:${page.glow ?? 'none'}`;
}

/**
 * What to draw for the pages near `current`, given what was drawn before.
 *
 * - A swipe needs nothing new: the page swiped to was already drawn, and the
 *   pager's offset had blended its glow in by the time it settled.
 * - Anything else that changes the current page or its colour (opening the
 *   viewer, a jump along a stack, a delete, a colour arriving late) fades the
 *   new glow in over the old one, over AMBIENT_FADE_MS.
 *
 * Returns `previous` itself when nothing changed, so it can be kept in state.
 */
export function nextBackdrop(previous: BackdropFrame | null, pages: readonly GlowPage[], current: number): BackdropFrame {
  const sorted = [...pages].sort((a, b) => a.index - b.index);
  const pageKeys = sorted.map(pageKey);
  const currentPage = sorted.find((page) => page.index === current) ?? null;
  const currentKey = currentPage ? pageKey(currentPage) : null;

  if (
    previous &&
    previous.current?.key === currentKey &&
    previous.pageKeys.length === pageKeys.length &&
    previous.pageKeys.every((key, i) => key === pageKeys[i])
  ) {
    return previous;
  }

  const wasDrawn = previous ? new Set(previous.pageKeys) : new Set<string>();
  const before = previous?.current ?? null;
  const changed = currentKey !== null && currentKey !== before?.key;
  const fresh = changed && !wasDrawn.has(currentKey) && (before?.glow ?? null) !== (currentPage?.glow ?? null);

  let seq = previous?.seq ?? 0;
  let leaving = previous?.leaving ?? null;
  if (fresh) {
    seq += 1;
    leaving = before?.glow ? { key: `leaving:${seq}`, glow: before.glow } : null;
  }

  const oldPanes = new Map((previous?.panes ?? []).map((pane) => [pane.key, pane]));
  const panes: GlowPane[] = [];
  for (const page of sorted) {
    if (!page.glow) continue;
    const key = pageKey(page);
    const kept = oldPanes.get(key);
    panes.push(kept ?? { key, index: page.index, glow: page.glow, fadeIn: fresh && key === currentKey });
  }

  return {
    pageKeys,
    current: currentPage && currentKey ? { key: currentKey, glow: currentPage.glow } : null,
    panes,
    leaving,
    seq,
  };
}

/** Once the leaving glow has faded out. */
export function dropLeaving(frame: BackdropFrame, key: string): BackdropFrame {
  return frame.leaving?.key === key ? { ...frame, leaving: null } : frame;
}
