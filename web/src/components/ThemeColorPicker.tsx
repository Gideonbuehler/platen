import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../hooks/useTheme';
import { api } from '../lib/api';
import { customHue, THEME_COLORS, tint } from '../lib/tint';
import { IconCheck } from './Icons';

/** As the slider moves, one save at the end of it. */
const SAVE_AFTER_MS = 500;
/** What the swatches show: the accent white text goes on. */
const SWATCH = '#6a4fd8';

/** The app's colour: a few to choose from, or any hue at all. Kept with the account. */
export function ThemeColorPicker({ onError }: { onError: (text: string) => void }) {
  const { color, setColor } = useTheme();
  const hue = customHue(color);
  const [lastHue, setLastHue] = useState(hue ?? 230);
  const timer = useRef(0);
  const unsaved = useRef<string | null>(null);

  const save = () => {
    window.clearTimeout(timer.current);
    const theme = unsaved.current;
    unsaved.current = null;
    if (theme === null) return;
    api.updateMe({ theme }).catch(() => onError('Could not save your color. It is only changed on this device.'));
  };
  const saveLatest = useRef(save);
  saveLatest.current = save;
  // Left before the save was due: now, then.
  useEffect(() => () => saveLatest.current(), []);

  const choose = (theme: string) => {
    setColor(theme);
    unsaved.current = theme;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveLatest.current(), SAVE_AFTER_MS);
  };

  return (
    <div className="theme-colors">
      <div className="theme-swatches" role="radiogroup" aria-label="Color">
        {THEME_COLORS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={color === key}
            className="theme-swatch"
            onClick={() => choose(key)}
          >
            <span className="theme-swatch-dot" style={{ background: tint(SWATCH, key) }}>
              {color === key && <IconCheck size={18} />}
            </span>
            {label}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={hue !== null}
          className="theme-swatch"
          onClick={() => choose(`hue-${lastHue}`)}
        >
          <span className="theme-swatch-dot is-custom">{hue !== null && <IconCheck size={18} />}</span>
          Custom
        </button>
      </div>
      {hue !== null && (
        <input
          type="range"
          className="theme-hue"
          min={0}
          max={359}
          value={hue}
          aria-label="Custom color"
          onChange={(event) => {
            const next = Number(event.target.value);
            setLastHue(next);
            choose(`hue-${next}`);
          }}
          style={{
            background: `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) =>
              tint(SWATCH, `hue-${Math.min(359, i * 30)}`),
            ).join(', ')})`,
          }}
        />
      )}
    </div>
  );
}
