import { Share } from 'react-native';
import { api, getServerUrl } from './api';
import { shareBase } from './url';

/**
 * Shares a public link to an album, through the share sheet. Reuses the
 * album's open link if it has one (no password, not expired), so sharing
 * twice does not leave two links to keep track of.
 */
export async function shareAlbumLink(albumId: string, albumName: string): Promise<void> {
  const now = Date.now();
  const existing = (await api.shareLinks()).find(
    (link) =>
      link.albumId === albumId && !link.hasPassword && (!link.expiresAt || Date.parse(link.expiresAt) > now),
  );
  const link = existing ?? (await api.createShareLink({ albumId }));
  const [info, server] = await Promise.all([api.serverInfo().catch(() => null), getServerUrl()]);
  const url = `${shareBase(info?.publicUrl, server ?? '')}/s/${link.key}`;
  await Share.share({ message: url, title: albumName });
}
