import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';

import { DEFAULT_THEME, knownTheme, tint } from '../lib/tint';

type ThemeChoice = 'dark' | 'light' | 'system';

interface ThemeContextValue {
  choice: ThemeChoice;
  /** What is actually on screen right now. */
  resolved: 'dark' | 'light';
  setChoice: (choice: ThemeChoice) => void;
  /** The colour theme (lib/tint). The account keeps it; this browser too, for before sign-in. */
  color: string;
  setColor: (color: string) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const STORAGE_KEY = 'platen.theme';
const COLOR_KEY = 'platen.theme.color';

/** The tokens with violet in them (styles/tokens.css). */
const TINTED = [
  'surface-base', 'surface-raised', 'surface-overlay', 'surface-hover', 'surface-active', 'scrim-soft',
  'text-primary', 'text-secondary', 'text-tertiary',
  'accent', 'accent-hover', 'accent-muted', 'accent-border', 'accent-contrast',
  'accent-text', 'accent-strong', 'accent-strong-hover', 'selected',
  'glass', 'glass-solid', 'chip', 'chip-hover',
  'photo-glass', 'photo-glass-deep', 'photo-glass-hover', 'photo-scrim', 'photo-text', 'photo-accent',
];

/** The violet of the aurora pictures where it is strongest. */
const AURORA_DARK = '#3c267b';
const AURORA_LIGHT = '#e7e2fa';

/** Puts the tokens in the colour, over the stylesheet's own violet for the light or dark theme in force. */
function applyColor(color: string, isLight: boolean): void {
  const root = document.documentElement;
  for (const name of [...TINTED, 'aurora-tint']) root.style.removeProperty(`--${name}`);
  root.toggleAttribute('data-tinted', color !== DEFAULT_THEME);
  if (color === DEFAULT_THEME) return;
  const drawn = getComputedStyle(root);
  const tinted = TINTED.map((name) => [name, tint(drawn.getPropertyValue(`--${name}`).trim(), color)] as const);
  for (const [name, value] of tinted) root.style.setProperty(`--${name}`, value);
  root.style.setProperty('--aurora-tint', tint(isLight ? AURORA_LIGHT : AURORA_DARK, color));
}

function readColor(): string {
  try {
    return knownTheme(localStorage.getItem(COLOR_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

function readStored(): ThemeChoice {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system') return raw;
  } catch {
    /* storage disabled */
  }
  // Dark is the product default, not the OS default: this is a photo viewer.
  return 'dark';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(readStored);
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true,
  );

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved: 'dark' | 'light' =
    choice === 'system' ? (systemPrefersDark ? 'dark' : 'light') : choice;

  const [color, setColorState] = useState(readColor);

  // Before anything is painted, so it never shows in violet first.
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved);
    applyColor(color, resolved === 'light');
    // Keep the mobile browser chrome in step with the page.
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--surface-base').trim());
  }, [resolved, color]);

  const setChoice = useCallback((next: ThemeChoice) => {
    setChoiceState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage disabled */
    }
  }, []);

  const setColor = useCallback((next: string) => {
    const known = knownTheme(next);
    setColorState(known);
    try {
      localStorage.setItem(COLOR_KEY, known);
    } catch {
      /* storage disabled */
    }
  }, []);

  const value = useMemo(
    () => ({ choice, resolved, setChoice, color, setColor }),
    [choice, resolved, setChoice, color, setColor],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside <ThemeProvider>');
  return context;
}
