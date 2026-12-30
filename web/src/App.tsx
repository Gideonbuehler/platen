import { lazy, Suspense, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { IconSpinner } from './components/Icons';
import { useTheme } from './hooks/useTheme';
import { useAuth } from './hooks/useAuth';
import { UploadsProvider } from './hooks/useUploads';
import { TimelinePage } from './pages/Timeline';

/*
 * Photos comes with the app. The rest is fetched when first opened, or, once
 * the photos are up and nothing else is going on, ahead of being asked for.
 */
const pages = {
  AlbumDetailPage: () => import('./pages/AlbumDetail').then((page) => ({ default: page.AlbumDetailPage })),
  AlbumsPage: () => import('./pages/Albums').then((page) => ({ default: page.AlbumsPage })),
  PeoplePage: () => import('./pages/People').then((page) => ({ default: page.PeoplePage })),
  SecurePage: () => import('./pages/Secure').then((page) => ({ default: page.SecurePage })),
  PlacesPage: () => import('./pages/Places').then((page) => ({ default: page.PlacesPage })),
  GroupDetailPage: () => import('./pages/GroupDetail').then((page) => ({ default: page.GroupDetailPage })),
  PersonDetailPage: () => import('./pages/PersonDetail').then((page) => ({ default: page.PersonDetailPage })),
  SearchPage: () => import('./pages/Search').then((page) => ({ default: page.SearchPage })),
  SettingsPage: () => import('./pages/Settings').then((page) => ({ default: page.SettingsPage })),
  InvitePage: () => import('./pages/Invite').then((page) => ({ default: page.InvitePage })),
  SharePage: () => import('./pages/Share').then((page) => ({ default: page.SharePage })),
  LoginPage: () => import('./pages/Login').then((page) => ({ default: page.LoginPage })),
};
const AlbumDetailPage = lazy(pages.AlbumDetailPage);
const AlbumsPage = lazy(pages.AlbumsPage);
const PeoplePage = lazy(pages.PeoplePage);
const SecurePage = lazy(pages.SecurePage);
const PlacesPage = lazy(pages.PlacesPage);
const GroupDetailPage = lazy(pages.GroupDetailPage);
const PersonDetailPage = lazy(pages.PersonDetailPage);
const SearchPage = lazy(pages.SearchPage);
const SettingsPage = lazy(pages.SettingsPage);
const InvitePage = lazy(pages.InvitePage);
const SharePage = lazy(pages.SharePage);
const LoginPage = lazy(pages.LoginPage);

const Waiting = () => (
  <div className="app-booting">
    <IconSpinner size={26} />
  </div>
);

export function App() {
  const { user, loading } = useAuth();
  const { setColor } = useTheme();
  // The one chosen on another device, or by whoever signs in here.
  const theirs = user?.theme;
  useEffect(() => {
    if (theirs) setColor(theirs);
  }, [theirs, setColor]);

  // A tapped notification, from the worker that shows them (public/sw.js).
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  useEffect(() => {
    // Not there on a plain http address.
    const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    if (!worker) return;
    const onMessage = ({ data }: MessageEvent<{ type?: string; url?: string } | null>) => {
      if (data?.type !== 'open' || !data.url?.startsWith('/albums')) return;
      // What it is about is newer than what this page has.
      for (const key of ['album', 'album-assets', 'album-activity', 'photo-social']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      navigate(data.url);
    };
    worker.addEventListener('message', onMessage);
    return () => worker.removeEventListener('message', onMessage);
  }, [navigate, queryClient]);

  const signedIn = user !== null;
  useEffect(() => {
    if (!signedIn) return;
    const timer = setTimeout(() => {
      // Places brings a whole map with it; that one waits to be opened.
      for (const page of [pages.AlbumsPage, pages.AlbumDetailPage, pages.SearchPage, pages.PeoplePage]) {
        page().catch(() => {});
      }
    }, 2_500);
    return () => clearTimeout(timer);
  }, [signedIn]);

  if (loading) return <Waiting />;

  return (
    <Suspense fallback={<Waiting />}>
    <Routes>
      {/* Public share viewer: reachable without an account, and deliberately
          outside the app shell so recipients see only the shared photos. */}
      <Route path="/s/:key" element={<SharePage />} />
      {/* An invitation to a shared album: shown signed in or not, to join in
          the app or here, creating an account if need be. */}
      <Route path="/i/:token" element={<InvitePage />} />

      {user ? (
        <Route
          path="*"
          element={
            <UploadsProvider>
              <AppShell>
                <Suspense fallback={<Waiting />}>
                <Routes>
                  <Route path="/" element={<TimelinePage key="all" variant="all" />} />
                  <Route
                    path="/favorites"
                    element={<TimelinePage key="favorites" variant="favorites" />}
                  />
                  <Route path="/archive" element={<TimelinePage key="archive" variant="archive" />} />
                  <Route path="/trash" element={<TimelinePage key="trash" variant="trash" />} />
                  <Route path="/albums" element={<AlbumsPage />} />
                  <Route path="/albums/:id" element={<AlbumDetailPage />} />
                  <Route path="/people" element={<PeoplePage />} />
                  <Route path="/people/:id" element={<PersonDetailPage />} />
                  <Route path="/secure" element={<SecurePage />} />
                  <Route path="/places" element={<PlacesPage />} />
                  <Route path="/groups/:id" element={<GroupDetailPage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
                </Suspense>
              </AppShell>
            </UploadsProvider>
          }
        />
      ) : (
        <Route path="*" element={<LoginPage />} />
      )}
    </Routes>
    </Suspense>
  );
}
