import type { Asset } from '../types';
import { api } from './api';
import { LOCAL_ID_PREFIX, localToAsset } from './gallery';
import { readLocalItem } from './localLibrary';
import { getViewerAssets } from './viewer';

/** A photo or video by id: from the viewer's list if it came from there, else afresh. */
export async function findAsset(id: string): Promise<Asset> {
  const known = getViewerAssets().find((asset) => asset.id === id);
  if (known) return known;
  if (id.startsWith(LOCAL_ID_PREFIX)) {
    const item = await readLocalItem(id.slice(LOCAL_ID_PREFIX.length));
    if (!item) throw new Error('This is no longer on the phone.');
    return localToAsset(item, false);
  }
  return api.asset(id);
}
