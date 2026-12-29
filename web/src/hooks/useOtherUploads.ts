import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UploadActivity, UploadActivityReport } from '@platen/shared';
import { api } from '../lib/api';
import { deviceName } from '../lib/deviceName';
import type { UploadSummary } from '../lib/uploadQueue';

const KEY = ['upload-activity'];
const REPORT_MS = 3_000;
const WATCH_MS = 4_000;
const IDLE_MS = 15_000;
/** How often the photos arriving from elsewhere are fetched for the grid. */
const REFRESH_MS = 20_000;
/** How long to say that another device has finished. */
const FINISHED_SECONDS = 60;

/** One per tab, kept over a reload so that the tab knows its own unfinished upload. */
function tabId(): string {
  const make = () => `web-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  try {
    const kept = sessionStorage.getItem('platen.upload-tab');
    if (kept) return kept;
    const id = make();
    sessionStorage.setItem('platen.upload-tab', id);
    return id;
  } catch {
    return make();
  }
}

export interface OtherUpload extends UploadActivity {
  /** This tab's own upload, cut short by a reload. */
  own: boolean;
}

/** Tells the person's other devices how this one is doing, and shows how they are. */
export function useOtherUploads(summary: UploadSummary): {
  others: OtherUpload[];
  dismiss: (upload: OtherUpload) => void;
} {
  const queryClient = useQueryClient();
  const [id] = useState(tabId);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const { active } = summary;

  const latest = useRef(summary);
  latest.current = summary;
  const startedAt = useRef('');
  const report = useCallback(
    (state?: UploadActivityReport['state']) => {
      const { total, uploaded, duplicates, failed, album, current } = latest.current;
      return api.reportUpload(id, {
        deviceName: deviceName(navigator.userAgent, navigator.maxTouchPoints),
        kind: 'web',
        state: state ?? (current?.phase === 'waiting' ? 'waiting' : 'uploading'),
        startedAt: startedAt.current,
        total,
        done: uploaded + duplicates,
        failed: failed.length,
        album: album?.name.slice(0, 200) ?? null,
        current: current && { name: current.name.slice(0, 300), progress: Math.min(1, Math.max(0, current.progress)) },
      });
    },
    [id],
  );

  const { data } = useQuery({
    queryKey: KEY,
    queryFn: () => (active ? report() : api.uploadActivity()),
    refetchInterval: (query) => {
      if (active) return REPORT_MS;
      return query.state.data?.some(({ state }) => state === 'uploading' || state === 'waiting') ? WATCH_MS : IDLE_MS;
    },
    // The other devices are watching this one, even if nobody is looking here.
    refetchIntervalInBackground: active,
    // Nothing is asked while the page is hidden, so catch up at once.
    refetchOnWindowFocus: 'always',
    retry: false,
  });

  useEffect(() => {
    if (!active) return;
    startedAt.current = new Date().toISOString();
    void queryClient.invalidateQueries({ queryKey: KEY });
    return () => {
      // Not on signing out, when there is no longer a session to say it with.
      void report('done').catch(() => {});
    };
  }, [active, queryClient, report]);

  // What another device sends belongs in this one's grid too. Told apart by
  // run, since a second one on the same device starts counting from nothing.
  const arrived = data
    ?.filter((one) => one.deviceId !== id && one.done > 0)
    .map((one) => `${one.deviceId} ${one.startedAt} ${one.done}`)
    .sort()
    .join();
  const shown = useRef<{ arrived?: string; at: number }>({ at: 0 });
  useEffect(() => {
    if (arrived === undefined || arrived === shown.current.arrived) return;
    // Just opened: the grid is as new as this is.
    if (shown.current.arrived === undefined || arrived === '') {
      shown.current.arrived = arrived;
      return;
    }
    const timer = setTimeout(
      () => {
        shown.current = { arrived, at: Date.now() };
        for (const key of ['assets', 'buckets', 'album-assets', 'albums']) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
      },
      Math.max(0, shown.current.at + REFRESH_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [arrived, queryClient]);

  const others = (data ?? [])
    .map((one): OtherUpload => {
      const own = one.deviceId === id;
      return { ...one, own, state: own && one.state !== 'done' ? 'stopped' : one.state };
    })
    .filter((one) => one.state !== 'done' || one.secondsAgo < FINISHED_SECONDS)
    .filter((one) => !(one.own && (active || one.state === 'done')) && !hidden.has(`${one.deviceId} ${one.startedAt}`));

  const dismiss = useCallback((upload: OtherUpload) => {
    setHidden((before) => new Set(before).add(`${upload.deviceId} ${upload.startedAt}`));
    // One that is still going is only hidden here.
    if (upload.state === 'stopped') void api.forgetUpload(upload.deviceId).catch(() => {});
  }, []);

  return { others, dismiss };
}
