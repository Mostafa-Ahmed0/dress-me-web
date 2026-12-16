// Export / import of everything in one JSON file, photos embedded as base64 data URLs.
import type { ClothingItem, SavedOutfit, UserProfile, WearEntry } from '../engine/model';
import { editClock } from './clock';
import { SYNC_TABLES, allItems, allSavedOutfits, allWears, clearAll, db, getImage, loadProfile, notify, pendingTx, saveProfile, type SyncTable } from './db';

export const BACKUP_FORMAT = 'wardrobe-match-backup';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  /** 1: no wear log; 2: adds `wears`. Both are accepted on import. */
  version: 1 | 2;
  exportedAt: string;
  profile: UserProfile;
  items: ClothingItem[];
  images: Record<string, string>;
  outfits: SavedOutfit[];
  wears?: WearEntry[];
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
    version: 2,
    exportedAt: new Date().toISOString(),
    profile: loadProfile(),
    items,
    images,
    outfits: await allSavedOutfits(),
    wears: await allWears(),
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
  const d = await db();
  // Sync: what the import replaces is deleted on the account too; everything imported is pushed.
  const now = editClock();
  const before: { table: SyncTable; uid: string }[] = [];
  for (const table of SYNC_TABLES) for (const r of await d.getAll(table)) if (r.uid) before.push({ table, uid: r.uid });
  const withSync = <T extends { uid?: string }>(r: T): T => ({ ...r, uid: r.uid ?? crypto.randomUUID(), modifiedAt: now });
  const items = data.items.map(withSync);
  const outfits = (data.outfits ?? []).map(withSync);
  const wears = (data.wears ?? []).map(withSync);
  const kept = new Set([...items, ...outfits, ...wears].map((r) => r.uid));
  await clearAll();
  const tx = d.transaction(['items', 'images', 'outfits', 'wears', 'pending'], 'readwrite');
  for (const [id, blob] of blobs) await tx.objectStore('images').put({ id, blob });
  for (const it of items) {
    await tx.objectStore('items').put(it);
    await pendingTx(tx, 'items', it.uid, false, now, true);
  }
  for (const o of outfits) {
    await tx.objectStore('outfits').put(o);
    await pendingTx(tx, 'outfits', o.uid, false, now);
  }
  for (const w of wears) {
    await tx.objectStore('wears').put(w);
    await pendingTx(tx, 'wears', w.uid, false, now);
  }
  for (const r of before) if (!kept.has(r.uid)) await pendingTx(tx, r.table, r.uid, true, now);
  await tx.done;
  if (data.profile) saveProfile({ ...loadProfile(), ...data.profile });
  notify();
  return data.items.length;
}
