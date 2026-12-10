import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  ACCENT_MAX_LIGHTNESS,
  ACCENT_MIN_LIGHTNESS,
  ambientFor,
  contrast,
  DEFAULT_AMBIENT,
  dropLeaving,
  GLASS,
  GLOW_MAX_LIGHTNESS,
  GLOW_MAX_SATURATION,
  glowPaneCurve,
  hueOf,
  interpolate,
  isNeutral,
  LEAVING_CURVE,
  lightnessOf,
  MIN_CONTRAST,
  nextBackdrop,
  parseHex,
  saturationOf,
  toHex,
  type GlowPage,
} from './ambient';
import { dark } from './theme';

/** Colours all round the wheel, light and dark, saturated and muted. */
function sweep(): string[] {
  const out: string[] = [];
  for (let h = 0; h < 360; h += 15) {
    for (const s of [0.35, 0.7, 1]) {
      for (const l of [0.15, 0.3, 0.5, 0.7, 0.85]) {
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const m = l - c / 2;
        const [r, g, b] =
          h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
        out.push(toHex({ r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 }));
      }
    }
  }
  return out;
}
const coloured = sweep().filter((hex) => !isNeutral(parseHex(hex)!));

/** Shortest way round the wheel between two hues. */
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe('ambient colours', () => {
  it('reads hex colours, long and short', () => {
    assert.deepEqual(parseHex('#1a7f86'), { r: 0x1a, g: 0x7f, b: 0x86 });
    assert.deepEqual(parseHex('1A7F86'), { r: 0x1a, g: 0x7f, b: 0x86 });
    assert.deepEqual(parseHex('#fa0'), { r: 255, g: 170, b: 0 });
    for (const bad of [null, undefined, '', '#12345', 'teal', '#gg0000']) assert.equal(parseHex(bad), null, String(bad));
    assert.equal(toHex({ r: 300, g: -1, b: 127.6 }), '#ff0080');
  });

  it('measures contrast as WCAG does', () => {
    assert.ok(Math.abs(contrast('#ffffff', '#000000') - 21) < 1e-9);
    assert.equal(contrast('#777777', '#777777'), 1);
  });

  it('gives no colour for greys, black and white, or nearly colourless photos', () => {
    for (const hex of ['#000000', '#080808', '#808080', '#f8f8f8', '#ffffff', '#f8f8e8', '#283038', '#9890a0']) {
      assert.equal(ambientFor(hex), DEFAULT_AMBIENT, hex);
    }
  });

  it('falls back to the default without a colour', () => {
    for (const missing of [null, undefined, '', 'not a colour']) assert.equal(ambientFor(missing), DEFAULT_AMBIENT);
    assert.equal(DEFAULT_AMBIENT.glow, null);
    assert.equal(DEFAULT_AMBIENT.accent, dark.accent);
  });

  it('keeps the glow very dark and muted', () => {
    for (const hex of coloured) {
      const { glow } = ambientFor(hex);
      assert.ok(glow, hex);
      // Rounding to whole channels moves lightness by up to half a step.
      assert.ok(lightnessOf(glow) <= GLOW_MAX_LIGHTNESS + 0.005, `${hex} → ${glow}`);
      assert.ok(saturationOf(glow) <= GLOW_MAX_SATURATION + 0.06, `${hex} → ${glow} saturation ${saturationOf(glow)}`);
    }
  });

  it('keeps the photo’s hue in the glow and the accent', () => {
    for (const hex of ['#1a7f86', '#d9822b', '#2b6cb0', '#3a7d44', '#b83280']) {
      const { glow, accent } = ambientFor(hex);
      assert.ok(hueGap(hueOf(glow!), hueOf(hex)) < 12, `${hex} glow ${glow}`);
      assert.ok(hueGap(hueOf(accent), hueOf(hex)) < 6, `${hex} accent ${accent}`);
    }
  });

  it('holds the accent between 55% and 70% lightness where the glass allows', () => {
    for (const hex of coloured) {
      const { accent } = ambientFor(hex);
      const l = lightnessOf(accent);
      assert.ok(l >= ACCENT_MIN_LIGHTNESS - 0.005, `${hex} → ${accent} at ${l}`);
      // Only raised past 70% to stay legible on the glass, and then not by much.
      if (l > ACCENT_MAX_LIGHTNESS + 0.005) assert.ok(l <= 0.85, `${hex} → ${accent} at ${l}`);
    }
    // Warm and green hues have room to spare: they stay inside the range.
    for (const hex of ['#d9822b', '#3a7d44', '#c9a227']) {
      const l = lightnessOf(ambientFor(hex).accent);
      assert.ok(l >= ACCENT_MIN_LIGHTNESS - 0.005 && l <= ACCENT_MAX_LIGHTNESS + 0.005, `${hex} at ${l}`);
    }
  });

  it('keeps the accent legible on the dark glass, and text on the accent legible', () => {
    for (const hex of [...coloured, null]) {
      const { accent, onAccent } = ambientFor(hex);
      assert.ok(contrast(accent, GLASS) >= MIN_CONTRAST, `${hex} → ${accent}: ${contrast(accent, GLASS).toFixed(2)}`);
      assert.ok(contrast(onAccent, accent) >= MIN_CONTRAST, `${hex} → ${onAccent} on ${accent}`);
    }
  });
});

describe('ambient glow blending', () => {
  const width = 420;

  it('shows only the current page’s glow at rest', () => {
    for (const page of [0, 3, 7]) {
      assert.equal(interpolate(page * width, glowPaneCurve(page, width)), 1);
      assert.equal(interpolate(page * width, glowPaneCurve(page - 1, width)), 0, 'previous');
      assert.equal(interpolate(page * width, glowPaneCurve(page + 1, width)), 0, 'next');
    }
  });

  it('blends two pages’ glows smoothly, without dipping, by the pager’s offset', () => {
    // Page 3 is drawn over page 2. Over black, with the mask at strength α:
    //   upper·α·u + lower·α·l·(1 − α·u)
    // With both glows the same, the sum should stay at α (a weight of 1).
    for (const alpha of [0.5, 0.75, 1]) {
      let previous = -1;
      for (let t = 0; t <= 1.0001; t += 0.05) {
        const offset = (2 + t) * width;
        const lower = interpolate(offset, glowPaneCurve(2, width));
        const upper = interpolate(offset, glowPaneCurve(3, width));
        const weight = upper + lower * (1 - alpha * upper);
        assert.ok(Math.abs(weight - 1) < 0.15, `α ${alpha}, t ${t.toFixed(2)}: ${weight.toFixed(3)}`);
        // The upper page's share only ever grows as it slides in.
        assert.ok(upper >= previous, 'monotonic');
        previous = upper;
        if (alpha === 0.75 && [0, 0.25, 0.5, 0.75, 1].some((step) => Math.abs(step - t) < 1e-6)) {
          assert.ok(Math.abs(weight - 1) < 1e-9, `exact at the mask's reference strength, t ${t}`);
        }
      }
    }
  });

  it('fades a leaving glow out on the same curve', () => {
    assert.equal(interpolate(0, LEAVING_CURVE), 1);
    assert.equal(interpolate(1, LEAVING_CURVE), 0);
    for (let t = 0; t <= 1; t += 0.1) {
      const weight = t + interpolate(t, LEAVING_CURVE) * (1 - t);
      assert.ok(Math.abs(weight - 1) < 0.15, `t ${t}: ${weight}`);
    }
  });
});

describe('which glow layers are drawn', () => {
  const pages = (around: number, glows: Record<number, string | null>, ids?: Record<number, string>): GlowPage[] =>
    [around - 1, around, around + 1]
      .filter((i) => i in glows)
      .map((i) => ({ index: i, id: ids?.[i] ?? `p${i}`, glow: glows[i] ?? null }));

  it('fades the first glow in from black on opening', () => {
    const frame = nextBackdrop(null, pages(1, { 0: '#100808', 1: '#081010', 2: null }), 1);
    assert.deepEqual(
      frame.panes.map((pane) => [pane.index, pane.fadeIn]),
      [
        [0, false],
        [1, true],
      ],
    );
    assert.equal(frame.leaving, null);
  });

  it('changes nothing for a swipe: the pager already blended the glow in', () => {
    const glows = { 0: '#100808', 1: '#081010', 2: '#080810', 3: '#101008' };
    const opened = nextBackdrop(null, pages(1, glows), 1);
    const swiped = nextBackdrop(opened, pages(2, glows), 2);
    assert.equal(swiped.leaving, null);
    const kept = swiped.panes.find((pane) => pane.index === 2)!;
    assert.equal(kept, opened.panes.find((pane) => pane.index === 2), 'the same layer, not rebuilt');
    assert.ok(swiped.panes.every((pane) => !pane.fadeIn || pane.index === 1), 'nothing new fades');
  });

  it('cross-fades from the old glow on a jump', () => {
    const opened = nextBackdrop(null, pages(1, { 0: '#100808', 1: '#081010', 2: '#080810' }), 1);
    const jumped = nextBackdrop(opened, pages(8, { 7: '#101008', 8: '#100810', 9: null }), 8);
    assert.deepEqual(jumped.leaving, { key: 'leaving:2', glow: '#081010' });
    assert.equal(jumped.panes.find((pane) => pane.index === 8)!.fadeIn, true);
    assert.equal(jumped.panes.find((pane) => pane.index === 7)!.fadeIn, false);
  });

  it('fades out to black when the new photo has no colour', () => {
    const opened = nextBackdrop(null, pages(1, { 0: null, 1: '#081010', 2: null }), 1);
    const jumped = nextBackdrop(opened, pages(5, { 4: null, 5: null, 6: null }), 5);
    assert.equal(jumped.panes.length, 0);
    assert.equal(jumped.leaving?.glow, '#081010');
  });

  it('fades a colour in that arrives after the photo is showing', () => {
    const opened = nextBackdrop(null, pages(1, { 0: null, 1: null, 2: null }), 1);
    assert.equal(opened.panes.length, 0);
    const coloured = nextBackdrop(opened, pages(1, { 0: null, 1: '#081010', 2: null }), 1);
    assert.equal(coloured.panes[0]!.fadeIn, true);
    assert.equal(coloured.leaving, null, 'from black');
  });

  it('does not fade when the photos move but the glow stays the same', () => {
    const opened = nextBackdrop(null, pages(2, { 1: '#100808', 2: '#081010', 3: '#081010' }, { 3: 'next' }), 2);
    // The current photo deleted: the next one, of the same colour, takes its place.
    const after = nextBackdrop(opened, pages(2, { 1: '#100808', 2: '#081010' }, { 2: 'next' }), 2);
    assert.equal(after.leaving, null);
    assert.ok(after.panes.every((pane) => !pane.fadeIn));
  });

  it('keeps the same frame when nothing changed, and drops a finished fade', () => {
    const input = pages(1, { 0: '#100808', 1: '#081010', 2: null });
    const opened = nextBackdrop(null, input, 1);
    assert.equal(nextBackdrop(opened, [...input].reverse(), 1), opened);
    const jumped = nextBackdrop(opened, pages(6, { 5: null, 6: '#100810', 7: null }), 6);
    assert.equal(dropLeaving(jumped, 'leaving:999'), jumped);
    assert.equal(dropLeaving(jumped, jumped.leaving!.key).leaving, null);
  });
});
