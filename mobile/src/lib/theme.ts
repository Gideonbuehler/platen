/**
 * Mobile design tokens.
 *
 * The accent and status colours mirror web/src/styles/tokens.css. The dark
 * surfaces are the phone's own: near-black with purple in it, under the aurora
 * (components/Aurora), with frosted glass over the top (components/Glass).
 */

export const dark = {
  surfaceBase: '#08070d',
  surfaceRaised: '#15111f',
  surfaceOverlay: '#1e1832',
  surfaceHover: '#2b2341',

  textPrimary: '#f3f1fa',
  textSecondary: '#aaa4be',
  textTertiary: '#8f88a6',
  textInverse: '#0b0b0e',

  borderSubtle: 'rgba(255,255,255,0.09)',
  borderDefault: 'rgba(255,255,255,0.14)',

  accent: '#8b7cf6',
  accentMuted: 'rgba(139,124,246,0.16)',
  accentContrast: '#0f0a2a',

  danger: '#f2555a',
  dangerMuted: 'rgba(242,85,90,0.14)',
  success: '#4ec98a',
  warning: '#f0b44c',
  warningMuted: 'rgba(240,180,76,0.14)',

  /** Purple light enough to read as text or a small icon. */
  accentText: '#b9adff',
  /** Purple deep enough for white text on it: buttons, badges. */
  accentStrong: '#6a4fd8',
  /** What is selected: a tab, a segment. */
  selected: 'rgba(104,78,214,0.42)',
  /** Glass: buttons, pills and bars over photos, and the deeper kind the dock and panels are. */
  glass: 'rgba(36,28,60,0.52)',
  glassDeep: 'rgba(30,23,50,0.76)',
  /** Over a real blur, on Android: clear enough to see it by. */
  glassBlurred: 'rgba(36,28,60,0.42)',
  glassEdge: 'rgba(255,255,255,0.13)',
  glassShine: 'rgba(255,255,255,0.16)',
  /** Quiet buttons and chips on the page itself. */
  chip: 'rgba(255,255,255,0.06)',
  chipOnGlass: 'rgba(255,255,255,0.09)',
  /** What someone said, on the page and on a sheet. */
  bubble: 'rgba(104,78,214,0.3)',
  bubbleOnGlass: 'rgba(104,78,214,0.36)',
  /** Between primary and secondary: a line that belongs to the one above it. */
  textSoft: '#c4bed6',
  /** The handle at the top of a sheet. */
  grabber: 'rgba(255,255,255,0.32)',
} as const;

export const light = {
  surfaceBase: '#fbfbf9',
  surfaceRaised: '#ffffff',
  surfaceOverlay: '#ffffff',
  surfaceHover: '#f1f1ee',

  textPrimary: '#17171a',
  textSecondary: '#5f5f68',
  textTertiary: '#8b8b95',
  textInverse: '#ffffff',

  borderSubtle: 'rgba(0,0,0,0.07)',
  borderDefault: 'rgba(0,0,0,0.12)',

  accent: '#5b4bd6',
  accentMuted: 'rgba(91,75,214,0.12)',
  accentContrast: '#ffffff',

  danger: '#cf2f37',
  dangerMuted: 'rgba(207,47,55,0.1)',
  success: '#1d8a55',
  warning: '#a8650a',
  warningMuted: 'rgba(168,101,10,0.1)',

  accentText: '#5b4bd6',
  accentStrong: '#5b4bd6',
  selected: 'rgba(91,75,214,0.16)',
  glass: 'rgba(255,255,255,0.72)',
  glassDeep: 'rgba(250,249,253,0.9)',
  glassBlurred: 'rgba(250,249,253,0.5)',
  glassEdge: 'rgba(0,0,0,0.08)',
  glassShine: 'rgba(255,255,255,0.9)',
  chip: 'rgba(40,20,90,0.05)',
  chipOnGlass: 'rgba(40,20,90,0.07)',
  bubble: 'rgba(91,75,214,0.12)',
  bubbleOnGlass: 'rgba(91,75,214,0.14)',
  textSoft: '#5f5f68',
  grabber: 'rgba(0,0,0,0.2)',
} as const;

export type Palette = typeof dark;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 18,
  xl: 26,
  full: 999,
} as const;

export const fontSize = {
  xs: 11,
  sm: 13,
  md: 15,
  lg: 18,
  xl: 24,
  xxl: 34,
} as const;
