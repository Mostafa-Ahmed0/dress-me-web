// Export / import of everything in one JSON file, photos embedded as base64 data URLs.
import type { ClothingItem, SavedOutfit, UserProfile } from '../engine/model';
import { allItems, allSavedOutfits, clearAll, db, getImage, loadProfile, notify, saveProfile } from './db';

export const BACKUP_FORMAT = 'wardrobe-match-backup';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  profile: UserProfile;
  items: ClothingItem[];
  images: Record<string, string>;
  outfits: SavedOutfit[];
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

async function dataUrlToBlob(url: string): Promise<Blob> {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) throw new Error('Bad image data');
  const bin = atob(m[3]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] || 'image/jpeg' });
}

export async function exportBackup(): Promise<Blob> {
  const items = await allItems();
  const images: Record<string, string> = {};
  for (const it of items) {
    const b = await getImage(it.imageId);
    if (b) images[it.imageId] = await blobToDataUrl(b);
  }
  const backup: Backup = {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: loadProfile(),
    items,
    images,
    outfits: await allSavedOutfits(),
  };
  return new Blob([JSON.stringify(backup)], { type: 'application/json' });
}

export function backupFileName(d = new Date()) {
  return `wardrobe-match-backup-${d.toISOString().slice(0, 10)}.json`;
}

/** Replaces all local data with the backup. Returns the number of items restored. */
export async function importBackup(file: Blob): Promise<number> {
  let data: Backup;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't a Wardrobe Match backup.");
  }
  if (data?.format !== BACKUP_FORMAT || !Array.isArray(data.items)) throw new Error("That file isn't a Wardrobe Match backup.");
  const blobs = new Map<string, Blob>();
  for (const [id, url] of Object.entries(data.images ?? {})) blobs.set(id, await dataUrlToBlob(url));
  await clearAll();
  const d = await db();
  const tx = d.transaction(['items', 'images', 'outfits'], 'readwrite');
  for (const [id, blob] of blobs) await tx.objectStore('images').put({ id, blob });
  for (const it of data.items) await tx.objectStore('items').put(it);
  for (const o of data.outfits ?? []) await tx.objectStore('outfits').put(o);
  await tx.done;
  if (data.profile) saveProfile({ ...loadProfile(), ...data.profile });
  notify();
  return data.items.length;
}
