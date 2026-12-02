import { Linking, Platform, Share } from 'react-native';
import { api, getServerUrl } from './api';
import { shareBase } from './url';
import type { Album } from '../types';

/**
 * Inviting someone to a shared album with a text: a link to the server's
 * invitation page, which shows the album and lets them join in the app, or
 * on the web, and create an account if they have none.
 */
async function inviteMessage(album: Album, canEdit: boolean): Promise<string> {
  const [invite, info, server] = await Promise.all([
    api.createInvite(album.id, canEdit),
    api.serverInfo().catch(() => null),
    getServerUrl(),
  ]);
  const url = `${shareBase(info?.publicUrl, server ?? '')}/i/${invite.token}`;
  return `Join my shared album “${album.name}” on Platen: ${url}`;
}

/** Opens the phone's messaging app with the invitation written; they pick who to send it to. */
export async function textInvite(album: Album, canEdit = true): Promise<void> {
  const message = await inviteMessage(album, canEdit);
  const sms = Platform.OS === 'ios' ? `sms:&body=${encodeURIComponent(message)}` : `sms:?body=${encodeURIComponent(message)}`;
  try {
    await Linking.openURL(sms);
  } catch {
    // No messaging app (a tablet): any app that sends text will do.
    await Share.share({ message });
  }
}

/** The same invitation through the share sheet: WhatsApp, email, anything. */
export async function shareInvite(album: Album, canEdit = true): Promise<void> {
  await Share.share({ message: await inviteMessage(album, canEdit), title: album.name });
}

/** Whether an album is shared: with anyone, or with you. */
export function isShared(album: Album, userId: string | undefined): boolean {
  return album.sharedWith.length > 0 || album.ownerId !== userId;
}
