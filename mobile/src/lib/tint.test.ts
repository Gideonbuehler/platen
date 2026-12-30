import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { dark, light } from './theme';
import { customHue, knownTheme, THEME_COLORS, tint, tintPalette } from './tint';

const luminance = (hex: string) =>
  [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};
const themes = [...THEME_COLORS.map(({ key }) => key), ...Array.from({ length: 36 }, (_, i) => `hue-${i * 10}`)];

describe('colour themes', () => {
  it('leave violet as it is drawn, and what is not violet alone', () => {
    assert.equal(tintPalette(dark, 'violet'), dark);
    for (const theme of themes) {
      const palette = tintPalette(dark, theme);
      for (const name of ['danger', 'success', 'warning', 'borderSubtle', 'glassShine'] as const) {
        assert.equal(palette[name], dark[name], `${theme} ${name}`);
      }
    }
    assert.notEqual(tint(dark.accent, 'green'), dark.accent);
    assert.match(tint(dark.glass, 'green'), /^rgba\(\d+,\d+,\d+,0\.52\)$/);
  });

  it('are as readable in every colour', () => {
    for (const theme of themes) {
      for (const [palette, base] of [
        [tintPalette(dark, theme), dark],
        [tintPalette(light, theme), light],
      ] as const) {
        const pairs = [
          ['#ffffff', 'accentStrong'],
          ['accentText', 'surfaceBase'],
          ['textPrimary', 'surfaceBase'],
          ['textSecondary', 'surfaceRaised'],
          ['accentContrast', 'accent'],
        ] as const;
        for (const [on, under] of pairs) {
          const of = (p: Record<string, string>) => contrast(on === '#ffffff' ? on : p[on]!, p[under]!);
          assert.ok(of(palette) >= Math.min(4.5, of(base) - 0.05), `${theme}: ${on} on ${under} is ${of(palette).toFixed(2)}`);
        }
      }
    }
  });

  it('know their names', () => {
    assert.deepEqual([customHue('hue-210'), customHue('hue-360'), customHue('blue')], [210, null, null]);
    assert.deepEqual([knownTheme('hue-9'), knownTheme('plaid'), knownTheme(undefined)], ['hue-9', 'violet', 'violet']);
  });
});
