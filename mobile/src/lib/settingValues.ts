import type { ServerSetting, ServerSettingValue } from '../types';

/**
 * Converting server settings between stored units and what a field shows.
 *
 * The server describes each number with a `scale` and `unit`, so 8589934592
 * bytes edits as "8" GiB. Mirrors web/src/components/ServerSettings.tsx.
 */

export function toDisplay(setting: ServerSetting, value: ServerSettingValue): string | boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    const shown = setting.scale ? value / setting.scale : value;
    return String(Number(shown.toPrecision(12)));
  }
  return value;
}

export function fromDisplay(
  setting: ServerSetting,
  shown: string | boolean,
): { value: ServerSettingValue } | { error: string } {
  if (setting.type === 'boolean') return { value: shown === true };
  if (setting.type === 'string') return { value: String(shown).trim() };

  const text = String(shown).trim().replace(',', '.');
  const number = Number(text);
  if (text === '' || !Number.isFinite(number)) return { error: 'Enter a number.' };

  let stored = setting.scale ? number * setting.scale : number;
  if (setting.integer) stored = Math.round(stored);
  if (setting.min !== undefined && stored < setting.min) {
    return { error: `At least ${String(toDisplay(setting, setting.min))}.` };
  }
  if (setting.max !== undefined && stored > setting.max) {
    return { error: `At most ${String(toDisplay(setting, setting.max))}.` };
  }
  return { value: stored };
}

export function describeValue(setting: ServerSetting, value: ServerSettingValue): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === '') return 'blank';
  const shown = String(toDisplay(setting, value));
  return setting.unit ? `${shown} ${setting.unit}` : shown;
}
