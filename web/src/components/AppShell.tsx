import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { useUploads } from '../hooks/useUploads';
import { useDock } from '../hooks/useDock';
import { desktop } from '../lib/desktop';
import { UploadPanel } from './UploadPanel';
import { UploadSheet } from './UploadSheet';
import { captureEntries, expandDroppedEntries } from '../lib/dropped-files';
import {
  IconAlbums,
  IconArchive,
  IconHeart,
  IconLogout,
  IconMap,
  IconMoon,
  IconMore,
  IconPhotos,
  IconPlus,
  IconSearch,
  IconSettings,
  IconSun,
  IconLock,
  IconTrash,
  IconUpload,
  IconUsers,
} from './Icons';
import './AppShell.css';

const NAV_ITEMS = [
  { to: '/', label: 'Photos', icon: IconPhotos, end: true },
  { to: '/search', label: 'Search', icon: IconSearch, end: false },
  { to: '/albums', label: 'Albums', icon: IconAlbums, end: false },
  { to: '/people', label: 'People', icon: IconUsers, end: false },
  { to: '/places', label: 'Places', icon: IconMap, end: false },
  { to: '/favorites', label: 'Favourites', icon: IconHeart, end: false },
  { to: '/archive', label: 'Archive', icon: IconArchive, end: false },
  { to: '/secure', label: 'Secure folder', icon: IconLock, end: false },
  { to: '/trash', label: 'Trash', icon: IconTrash, end: false },
];

/** On a phone: the dock's own places, and behind More, the rest of the list above. */
const DOCK = ['/', '/search', '/albums'];

const DockItem = ({ to, label, icon: Icon, end }: (typeof NAV_ITEMS)[number]) => (
  <NavLink to={to} end={end} className={({ isActive }) => `dock-item${isActive ? ' is-active' : ''}`}>
    <Icon size={21} />
    <span>{label}</span>
  </NavLink>
);

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { resolved, setChoice } = useTheme();
  const { addFiles, addDropped, pickFiles, target } = useUploads();
  const navigate = useNavigate();
  const location = useLocation();

  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const compact = useDock();
  // In an album, straight into it; anywhere else, ask where.
  const upload = () => (target ? pickFiles(target) : setUploadOpen(true));

  // Close transient UI whenever the route changes.
  useEffect(() => {
    setMenuOpen(false);
    setMoreOpen(false);
    setUploadOpen(false);
  }, [location.pathname]);

  // ---- drag and drop -----------------------------------------------------
  // dragenter/dragleave fire for every child element, so a plain boolean
  // flickers. Counting entries against exits is the reliable way to know when
  // the pointer has genuinely left the window.
  useEffect(() => {
    let depth = 0;

    const onDragEnter = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      depth++;
      setDragging(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    const onDragLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!event.dataTransfer) return;
      event.preventDefault();

      // Capture the entries synchronously — the DataTransfer is emptied the
      // moment this handler returns, so this cannot wait for the walk.
      const entries = captureEntries(event.dataTransfer);
      const fallback = Array.from(event.dataTransfer.files);

      void expandDroppedEntries(entries).then((dropped) => {
        // Older browsers without the Entries API still get plain file drops.
        if (entries.some(Boolean)) addDropped(dropped, target);
        else addFiles(fallback, target);
      });
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [addFiles, addDropped, target]);

  return (
    <div className="shell">
      <aside className="shell-sidebar glass">
        <div className="shell-brand" onClick={() => navigate('/')}>
          <span>Platen</span>
        </div>

        <nav className="shell-nav">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `shell-nav-item${isActive ? ' is-active' : ''}`}
            >
              <Icon size={19} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="shell-sidebar-footer">
          <button
            type="button"
            className="btn btn-primary shell-upload"
            onClick={upload}
          >
            <IconUpload size={17} />
            {target ? 'Add to album' : 'Upload'}
          </button>

          <div className="shell-user">
            <button
              type="button"
              className="shell-user-button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
            >
              <span className="shell-avatar">{user?.name.charAt(0).toUpperCase() ?? '?'}</span>
              <span className="shell-user-name">{user?.name}</span>
            </button>

            {menuOpen && (
              <div className="shell-menu" role="menu">
                <button
                  type="button"
                  className="shell-menu-item"
                  onClick={() => setChoice(resolved === 'dark' ? 'light' : 'dark')}
                >
                  {resolved === 'dark' ? <IconSun size={17} /> : <IconMoon size={17} />}
                  {resolved === 'dark' ? 'Light theme' : 'Dark theme'}
                </button>
                <button
                  type="button"
                  className="shell-menu-item"
                  onClick={() => navigate('/settings')}
                >
                  <IconSettings size={17} />
                  Settings
                </button>
                {desktop && (
                  <button type="button" className="shell-menu-item" onClick={() => void desktop?.openBackup()}>
                    <IconUpload size={17} />
                    Folder backup
                  </button>
                )}
                <button type="button" className="shell-menu-item is-danger" onClick={() => void logout()}>
                  <IconLogout size={17} />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      <main className="shell-main">
        {/* Keyed, so that each place fades in as it is opened. */}
        <div key={location.pathname} className="shell-page">
          {children}
        </div>
      </main>

      <nav className={`dock${compact ? ' is-compact' : ''}`} aria-label="Main">
        <div className="dock-bar glass">
          {NAV_ITEMS.slice(0, 2).map((item) => (
            <DockItem key={item.to} {...item} />
          ))}
          <button type="button" className="dock-add" onClick={upload} aria-label={target ? `Add photos to ${target.name}` : 'Upload'}>
            <IconPlus size={24} />
          </button>
          <DockItem {...NAV_ITEMS[2]!} />
          <button
            type="button"
            className={`dock-item${DOCK.includes(`/${location.pathname.split('/')[1]}`) ? '' : ' is-active'}`}
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
          >
            <IconMore size={21} />
            <span>More</span>
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="dialog-backdrop" onClick={() => setMoreOpen(false)}>
          <div className="dialog card more-sheet" role="dialog" aria-modal="true" aria-label="More" onClick={(event) => event.stopPropagation()}>
            <div className="more-grid">
              {NAV_ITEMS.slice(3).map(({ to, label, icon: Icon }) => (
                <Link key={to} to={to} className="more-tile" onClick={() => setMoreOpen(false)}>
                  <Icon size={22} />
                  {label}
                </Link>
              ))}
              <Link to="/settings" className="more-tile" onClick={() => setMoreOpen(false)}>
                <IconSettings size={22} />
                Settings
              </Link>
              {desktop && (
                <button type="button" className="more-tile" onClick={() => void desktop?.openBackup()}>
                  <IconUpload size={22} />
                  Folder backup
                </button>
              )}
            </div>
            <div className="more-account">
              <span className="shell-avatar">{user?.name.charAt(0).toUpperCase() ?? '?'}</span>
              <span className="shell-user-name">{user?.name}</span>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setChoice(resolved === 'dark' ? 'light' : 'dark')}
                aria-label={resolved === 'dark' ? 'Light theme' : 'Dark theme'}
              >
                {resolved === 'dark' ? <IconSun size={19} /> : <IconMoon size={19} />}
              </button>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => void logout()} aria-label="Sign out">
                <IconLogout size={19} />
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadOpen && <UploadSheet onClose={() => setUploadOpen(false)} />}

      {dragging && (
        <div className="shell-dropzone">
          <div className="shell-dropzone-card">
            <IconUpload size={34} />
            <h2>Drop to upload</h2>
            <p>{target ? `Photos and videos go into ${target.name}` : 'Photos and videos are added to your library'}</p>
          </div>
        </div>
      )}

      <UploadPanel />
    </div>
  );
}
