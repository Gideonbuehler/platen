import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { isMediaFile, type DroppedFiles } from '../lib/dropped-files';
import { cancelHashing, hashFile } from '../lib/hashFile';
import { UploadQueue, type UploadAlbum, type UploadSummary } from '../lib/uploadQueue';

interface UploadsContextValue {
  summary: UploadSummary;
  /** Things worth knowing about the last drop, such as files left out of it. */
  notices: string[];
  addFiles: (files: File[], album?: UploadAlbum | null) => void;
  addDropped: (dropped: DroppedFiles, album?: UploadAlbum | null) => void;
  /** Opens the system's photo picker; what is chosen goes to the album, if one is given. */
  pickFiles: (album?: UploadAlbum | null) => void;
  /** The album on screen, where a drop or the Upload button should send photos. */
  target: UploadAlbum | null;
  setTarget: (album: UploadAlbum | null) => void;
  retryFailed: () => void;
  dismiss: () => void;
}

const EMPTY: UploadSummary = {
  total: 0,
  uploaded: 0,
  duplicates: 0,
  failed: [],
  unfiled: [],
  album: null,
  current: null,
  active: false,
};

/** When to look again for the previews of what has just been uploaded. */
const PREVIEW_CHECKS_MS = [3_000, 9_000, 25_000];

const UploadsContext = createContext<UploadsContextValue | null>(null);

export function UploadsProvider({ children }: { children: ReactNode }) {
  const [summary, setSummary] = useState<UploadSummary>(EMPTY);
  const [notices, setNotices] = useState<string[]>([]);
  const queryClient = useQueryClient();

  const previewChecks = useRef<ReturnType<typeof setTimeout>[]>([]);
  const queueRef = useRef<UploadQueue | null>(null);
  queueRef.current ??= new UploadQueue({
    hash: hashFile,
    alreadyStored: api.alreadyStored,
    upload: async (file, onProgress, signal, checksum) => {
      const { asset, duplicate } = await api.uploadFile(file, onProgress, signal, checksum);
      return { id: asset.id, duplicate };
    },
    waitForServer: api.waitForServer,
    fileInAlbum: api.fileInAlbum,
    onFiled: (albumId) => {
      void queryClient.invalidateQueries({ queryKey: ['album-assets', albumId] });
      void queryClient.invalidateQueries({ queryKey: ['album', albumId] });
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      void queryClient.invalidateQueries({ queryKey: ['album-activity'] });
    },
    onChange: setSummary,
    onSettled: () => {
      // Everything landed — refresh the timeline so new photos appear.
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['buckets'] });
      // The server makes previews after the upload; without these the new
      // photos would say "Processing" until the page was opened again.
      previewChecks.current.forEach(clearTimeout);
      previewChecks.current = PREVIEW_CHECKS_MS.map((ms) =>
        setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: ['assets'] });
          void queryClient.invalidateQueries({ queryKey: ['album-assets'] });
        }, ms),
      );
    },
  });
  const queue = queueRef.current;

  // This unmounts on signing out, and the next account must not get the rest.
  useEffect(
    () => () => {
      queue.reset();
      previewChecks.current.forEach(clearTimeout);
      cancelHashing();
    },
    [queue],
  );

  // Closing the tab ends the upload, so have the browser ask first.
  useEffect(() => {
    if (!summary.active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [summary.active]);

  // A phone that locks its screen stops the page, and the upload with it.
  // Browsers offer this on https only; elsewhere the upload just resumes.
  useEffect(() => {
    if (!summary.active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const hold = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (sentinel) => {
          if (over) void sentinel.release();
          else lock = sentinel;
        },
        () => {},
      );
    };
    hold();
    // Let go of by the browser whenever the page is hidden.
    document.addEventListener('visibilitychange', hold);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release();
    };
  }, [summary.active]);

  const [target, setTarget] = useState<UploadAlbum | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pickedFor = useRef<UploadAlbum | null>(null);
  const pickFiles = useCallback((album: UploadAlbum | null = null) => {
    pickedFor.current = album;
    inputRef.current?.click();
  }, []);

  const addFiles = useCallback(
    (files: File[], album: UploadAlbum | null = null) => queue.add(files.filter(isMediaFile), album),
    [queue],
  );

  const addDropped = useCallback(
    ({ files, limit, unreadable }: DroppedFiles, album: UploadAlbum | null = null) => {
      const next: string[] = [];
      if (limit !== null) {
        next.push(
          `Only the first ${limit.toLocaleString()} files were added. When they finish, drop the folder again in smaller parts to add the rest.`,
        );
      }
      if (unreadable > 0) {
        next.push(
          `${unreadable.toLocaleString()} ${unreadable === 1 ? 'file or folder' : 'files or folders'} could not be opened and ${unreadable === 1 ? 'was' : 'were'} left out.`,
        );
      }
      setNotices(next);
      queue.add(files, album);
    },
    [queue],
  );

  const retryFailed = useCallback(() => queue.retryFailed(), [queue]);
  const dismiss = useCallback(() => {
    setNotices([]);
    queue.dismiss();
  }, [queue]);

  const value = useMemo(
    () => ({ summary, notices, addFiles, addDropped, pickFiles, target, setTarget, retryFailed, dismiss }),
    [summary, notices, addFiles, addDropped, pickFiles, target, retryFailed, dismiss],
  );
  return (
    <UploadsContext.Provider value={value}>
      {children}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        hidden
        onChange={(event) => {
          if (event.target.files?.length) addFiles(Array.from(event.target.files), pickedFor.current);
          // Reset so selecting the same file twice still fires a change event.
          event.target.value = '';
        }}
      />
    </UploadsContext.Provider>
  );
}

export function useUploads(): UploadsContextValue {
  const context = useContext(UploadsContext);
  if (!context) throw new Error('useUploads must be used inside <UploadsProvider>');
  return context;
}

/** While this page is up, uploads started from anywhere on it go to its album. */
export function useUploadTarget(album: UploadAlbum | null): void {
  const { setTarget } = useUploads();
  const id = album?.id;
  const name = album?.name;
  useEffect(() => {
    if (id === undefined || name === undefined) return;
    setTarget({ id, name });
    return () => setTarget(null);
  }, [id, name, setTarget]);
}
