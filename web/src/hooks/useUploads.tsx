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
import { UploadQueue, type UploadSummary } from '../lib/uploadQueue';

interface UploadsContextValue {
  summary: UploadSummary;
  /** Things worth knowing about the last drop, such as files left out of it. */
  notices: string[];
  addFiles: (files: File[]) => void;
  addDropped: (dropped: DroppedFiles) => void;
  retryFailed: () => void;
  dismiss: () => void;
}

const EMPTY: UploadSummary = {
  total: 0,
  uploaded: 0,
  duplicates: 0,
  failed: [],
  current: null,
  active: false,
};

const UploadsContext = createContext<UploadsContextValue | null>(null);

export function UploadsProvider({ children }: { children: ReactNode }) {
  const [summary, setSummary] = useState<UploadSummary>(EMPTY);
  const [notices, setNotices] = useState<string[]>([]);
  const queryClient = useQueryClient();

  const queueRef = useRef<UploadQueue | null>(null);
  queueRef.current ??= new UploadQueue({
    hash: hashFile,
    alreadyStored: api.alreadyStored,
    upload: api.uploadFile,
    onChange: setSummary,
    onSettled: () => {
      // Everything landed — refresh the timeline so new photos appear.
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['buckets'] });
    },
  });
  const queue = queueRef.current;

  // This unmounts on signing out, and the next account must not get the rest.
  useEffect(
    () => () => {
      queue.reset();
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

  const addFiles = useCallback((files: File[]) => queue.add(files.filter(isMediaFile)), [queue]);

  const addDropped = useCallback(
    ({ files, limit, unreadable }: DroppedFiles) => {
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
      queue.add(files);
    },
    [queue],
  );

  const retryFailed = useCallback(() => queue.retryFailed(), [queue]);
  const dismiss = useCallback(() => {
    setNotices([]);
    queue.dismiss();
  }, [queue]);

  const value = useMemo(
    () => ({ summary, notices, addFiles, addDropped, retryFailed, dismiss }),
    [summary, notices, addFiles, addDropped, retryFailed, dismiss],
  );
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
}

export function useUploads(): UploadsContextValue {
  const context = useContext(UploadsContext);
  if (!context) throw new Error('useUploads must be used inside <UploadsProvider>');
  return context;
}
