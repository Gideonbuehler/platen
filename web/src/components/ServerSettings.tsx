import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ServerSetting, ServerSettingValue } from '@platen/shared';
import { api } from '../lib/api';

/**
 * Admin editor for every server setting the UI can change.
 *
 * The server describes each setting (type, bounds, unit), so this renders
 * whatever it is given rather than knowing about any one of them. Edits are
 * collected into a draft and saved together; the server validates the whole
 * batch with the same rules it applies to environment variables.
 */

type Draft = Record<string, string | boolean>;

/** Stored units to what the field shows: 8589934592 bytes edits as "8". */
function toDisplay(setting: ServerSetting, value: ServerSettingValue): string | boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    const shown = setting.scale ? value / setting.scale : value;
    return String(Number(shown.toPrecision(12)));
  }
  return value;
}

/** The reverse, or an error message the field shows. */
function fromDisplay(
  setting: ServerSetting,
  shown: string | boolean,
): { value: ServerSettingValue } | { error: string } {
  if (setting.type === 'boolean') return { value: shown === true };
  if (setting.type === 'string') return { value: String(shown).trim() };

  const text = String(shown).trim();
  const number = Number(text);
  if (text === '' || !Number.isFinite(number)) return { error: 'Enter a number.' };

  let stored = setting.scale ? number * setting.scale : number;
  if (setting.integer) stored = Math.round(stored);
  if (setting.min !== undefined && stored < setting.min) {
    return { error: `At least ${toDisplay(setting, setting.min) as string}.` };
  }
  if (setting.max !== undefined && stored > setting.max) {
    return { error: `At most ${toDisplay(setting, setting.max) as string}.` };
  }
  return { value: stored };
}

function describeValue(setting: ServerSetting, value: ServerSettingValue): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === '') return 'blank';
  const shown = toDisplay(setting, value);
  return setting.unit ? `${shown as string} ${setting.unit}` : String(shown);
}

export function ServerSettings({ onMessage }: { onMessage: (kind: 'ok' | 'error', text: string) => void }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['server-settings'], queryFn: api.serverSettings });

  const [draft, setDraft] = useState<Draft>({});
  const [showFixed, setShowFixed] = useState(false);

  // The draft starts from what the server says and is rebuilt after a save.
  const initial = useMemo<Draft>(() => {
    const next: Draft = {};
    for (const setting of data?.settings ?? []) next[setting.key] = toDisplay(setting, setting.value);
    return next;
  }, [data]);
  useEffect(() => setDraft(initial), [initial]);

  const groups = useMemo(() => {
    const byGroup = new Map<string, ServerSetting[]>();
    for (const setting of data?.settings ?? []) {
      byGroup.set(setting.group, [...(byGroup.get(setting.group) ?? []), setting]);
    }
    return [...byGroup.entries()];
  }, [data]);

  const errors: Record<string, string> = {};
  const changes: Record<string, ServerSettingValue> = {};
  for (const setting of data?.settings ?? []) {
    const shown = draft[setting.key];
    if (shown === undefined || shown === initial[setting.key]) continue;
    const parsed = fromDisplay(setting, shown);
    if ('error' in parsed) errors[setting.key] = parsed.error;
    else changes[setting.key] = parsed.value;
  }
  const changeCount = Object.keys(changes).length + Object.keys(errors).length;
  const hasErrors = Object.keys(errors).length > 0;

  const save = useMutation({
    mutationFn: () => api.updateServerSettings(changes),
    onSuccess: (result) => {
      queryClient.setQueryData(['server-settings'], result);
      // Feature switches show up elsewhere on this page and in the nav.
      void queryClient.invalidateQueries({ queryKey: ['search-status'] });
      void queryClient.invalidateQueries({ queryKey: ['face-status'] });
      const restart = result.settings.some((s) => s.pendingRestart);
      onMessage(
        'ok',
        restart
          ? 'Saved. Some changes take effect after the container restarts.'
          : 'Saved. Changes are live.',
      );
    },
    onError: (error: unknown) =>
      onMessage('error', error instanceof Error ? error.message : 'Could not save settings.'),
  });

  if (!data) {
    return (
      <section className="settings-section card">
        <h2>Server</h2>
        <p className="settings-hint">Loading…</p>
      </section>
    );
  }

  return (
    <section className="settings-section card">
      <h2>Server</h2>
      <p className="settings-hint">
        These override the container&apos;s environment variables and are kept in the database, so
        they survive updates. Reset a setting to go back to the container&apos;s value.
      </p>

      {groups.map(([group, settings]) => (
        <fieldset key={group} className="server-settings-group">
          <legend>{group}</legend>

          {settings.map((setting) => {
            const shown = draft[setting.key] ?? initial[setting.key]!;
            const id = `setting-${setting.key}`;
            const atContainerValue =
              shown === toDisplay(setting, setting.containerValue);

            return (
              <div key={setting.key} className="server-setting">
                <div className="server-setting-text">
                  <label htmlFor={id} className="server-setting-label">
                    {setting.label}
                    {setting.overridden && <span className="settings-badge">Custom</span>}
                    {setting.pendingRestart && (
                      <span className="settings-badge is-warning">Restart to apply</span>
                    )}
                    {setting.restartRequired && !setting.pendingRestart && (
                      <span className="server-setting-note">needs restart</span>
                    )}
                  </label>
                  <p className="server-setting-description">{setting.description}</p>
                  <p className="server-setting-meta">
                    <code>{setting.key}</code>
                    {' · container: '}
                    {describeValue(setting, setting.containerValue)}
                    {!atContainerValue && (
                      <>
                        {' · '}
                        <button
                          type="button"
                          className="server-setting-reset"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              [setting.key]: toDisplay(setting, setting.containerValue),
                            })
                          }
                        >
                          Reset
                        </button>
                      </>
                    )}
                  </p>
                  {errors[setting.key] && (
                    <p className="server-setting-error" role="alert">
                      {errors[setting.key]}
                    </p>
                  )}
                </div>

                <div className="server-setting-control">
                  {setting.type === 'boolean' ? (
                    <input
                      id={id}
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={shown === true}
                      onChange={(event) => setDraft({ ...draft, [setting.key]: event.target.checked })}
                    />
                  ) : (
                    <div className="server-setting-input">
                      <input
                        id={id}
                        className="input"
                        inputMode={setting.type === 'number' ? 'decimal' : undefined}
                        placeholder={setting.placeholder}
                        value={String(shown)}
                        aria-invalid={errors[setting.key] ? true : undefined}
                        onChange={(event) => setDraft({ ...draft, [setting.key]: event.target.value })}
                      />
                      {setting.unit && <span className="server-setting-unit">{setting.unit}</span>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </fieldset>
      ))}

      <div className="server-settings-bar">
        <button
          type="button"
          className="btn btn-primary"
          disabled={changeCount === 0 || hasErrors || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Saving…' : changeCount > 0 ? `Save ${changeCount} change${changeCount === 1 ? '' : 's'}` : 'Saved'}
        </button>
        {changeCount > 0 && (
          <button type="button" className="btn btn-ghost" onClick={() => setDraft(initial)}>
            Discard
          </button>
        )}
      </div>

      <button
        type="button"
        className="server-setting-reset server-settings-fixed-toggle"
        onClick={() => setShowFixed(!showFixed)}
        aria-expanded={showFixed}
      >
        {showFixed ? 'Hide' : 'Show'} container settings that can&apos;t be changed here
      </button>
      {showFixed && (
        <dl className="server-settings-fixed">
          {data.fixed.map((item) => (
            <div key={item.key}>
              <dt>{item.label}</dt>
              <dd>
                <code>{item.value}</code>
                <span>{item.description}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
