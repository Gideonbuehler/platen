import type { UploadActivity, UploadActivityReport } from '../types';

// Kept free of React Native imports so it runs under plain Node in tests.

/** The server takes a device for gone after 90 seconds without a word. */
const REPORT_MS = 5_000;

/**
 * Tells the server how a run on this phone is going, for the person's other
 * devices to show. Repeats itself while one long video goes up, and never gets
 * in the way of the backup: a report that fails is simply left out.
 */
export function startUploadReport(
  send: (report: UploadActivityReport) => Promise<unknown>,
  base: Pick<UploadActivityReport, 'deviceName' | 'total' | 'album'>,
): { update: (done: number, failed: number, name: string | null) => void; finish: () => void } {
  const report: UploadActivityReport = {
    ...base,
    kind: 'phone',
    state: 'uploading',
    startedAt: new Date().toISOString(),
    done: 0,
    failed: 0,
    current: null,
  };
  const tell = () => void send({ ...report }).catch(() => {});
  const timer = setInterval(tell, REPORT_MS);
  let told = false;
  return {
    update(done, failed, name) {
      report.done = done;
      report.failed = failed;
      report.current = name ? { name: name.slice(0, 300), progress: 0 } : null;
      if (!told) tell();
      told = true;
    },
    finish() {
      clearInterval(timer);
      if (!told) return;
      report.current = null;
      // Cut short (unplugged, off Wi-Fi, stopped): the rest goes another time.
      if (report.done + report.failed < report.total) report.total = report.done + report.failed;
      report.state = 'done';
      tell();
    },
  };
}

/** What to say about another device's upload. */
export function describeUpload(upload: UploadActivity): { detail: string; fraction: number | null } {
  const { state, total, done, failed, current, album } = upload;
  const amount = `${done.toLocaleString()} of ${total.toLocaleString()}`;
  const fraction = total > 0 ? Math.min(1, (done + failed + (current?.progress ?? 0)) / total) : 0;
  const lost = failed > 0 ? `, ${failed.toLocaleString()} failed` : '';
  switch (state) {
    case 'uploading':
      return { detail: `${amount}${album ? ` into ${album}` : ''}${lost}`, fraction };
    case 'waiting':
      return { detail: `${amount} · waiting for its connection${lost}`, fraction };
    case 'stopped':
      return { detail: `Stopped at ${amount}${lost}. Open Platen there to carry on.`, fraction: null };
    case 'done':
      return { detail: `${done.toLocaleString()} uploaded${lost}`, fraction: null };
  }
}
