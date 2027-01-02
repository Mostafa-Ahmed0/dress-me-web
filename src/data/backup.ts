// Export / import of everything in one JSON file, photos embedded as base64 data URLs.
import {
  CATEGORIES, FORMALITIES, MAX_NOTE, PATTERNS, SEASONS, UNDERTONES, emptyProfile, newItem,
  type ClothingItem, type GeoLocation, type ItemColor, type SavedOutfit, type Rating, type UserProfile, type WearEntry,
  isSpecial,
} from '../engine/model';
import { nextEditTime } from './clock';
import { isPrice } from '../sync/format';
import { SYNC_TABLES, TRIP_KEY, WEEK_KEY, allItems, allRatings, allSavedOutfits, allWears, cutoutId, db, getImage, imageRecord, loadProfile, namesBefore, notify, pendingTx, saveProfile, waitingPhotos, writeJsonValue, type StoredImage, type SyncTable } from './db';
import { applyTrip, encodeTrip, type TripData } from './trip';
import { applyWeek, encodeWeek, type WeekData } from './week';

export const BACKUP_FORMAT = 'wardrobe-match-backup';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  /** 1: no wear log; 2: adds `wears`. Both are accepted on import. */
  version: 1 | 2;
  exportedAt: string;
  profile: UserProfile;
  items: ClothingItem[];
  /** Photos, and the pictures without background under [cutoutId]; those are missing in older backups. */
  images: Record<string, string>;
  outfits: SavedOutfit[];
  wears?: WearEntry[];
  /** Thumbs; missing in backups made before they existed. */
  ratings?: Rating[];
  /** What the user chose for the week; missing in older backups. */
  week?: WeekData;
  trip?: TripData;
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

/** [missing] gets the photos that are not on this device, such as those still on their way from the account. */
export async function exportBackup(missing: string[] = []): Promise<Blob> {
  const items = await allItems();
  const images: Record<string, string> = {};
  for (const it of items) {
    const b = await getImage(it.imageId);
    if (b) images[it.imageId] = await blobToDataUrl(b);
    else if (it.imageId) missing.push(it.imageId);
    // Its picture too: what was touched up by hand could not be made again, and a drawn one costs one of the day's.
    const cut = b && (await getImage(cutoutId(it.imageId)));
    if (cut) images[cutoutId(it.imageId)] = await blobToDataUrl(cut);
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
    ratings: await allRatings(),
    week: encodeWeek((id) => items.find((i) => i.id === id)?.uid),
    trip: encodeTrip((id) => items.find((i) => i.id === id)?.uid),
  };
  return new Blob([JSON.stringify(backup)], { type: 'application/json' });
}

export function backupFileName(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0'); // the user's own day, not UTC's
  return `wardrobe-match-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

const DAMAGED = 'This backup is damaged or from a newer version of the app. Nothing was changed.';

const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const oneOf = <T>(list: readonly T[], x: unknown): T | undefined => (list.includes(x as T) ? (x as T) : undefined);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** The sync id as the account server writes it (it takes only UUIDs), or a new one. */
const syncId = (x: unknown) => (typeof x === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x) ? x.toLowerCase() : crypto.randomUUID());

/** An item with every field the screens rely on: what is missing or unknown gets the category's default. */
function repairItem(i: ClothingItem): ClothingItem {
  return {
    ...newItem({
      category: i.category,
      id: i.id,
      imageId: typeof i.imageId === 'string' ? i.imageId : '',
      name: typeof i.name === 'string' ? i.name : null,
      colors: (list(i.colors) as ItemColor[]).filter((c) => isNumber(c?.argb)).map((c) => ({ argb: c.argb, proportion: isNumber(c.proportion) ? c.proportion : 0 })),
      warmth: isNumber(i.warmth) ? Math.min(5, Math.max(1, Math.round(i.warmth))) : undefined,
      formality: oneOf(FORMALITIES, i.formality),
      pattern: oneOf(PATTERNS, i.pattern),
      waterResistant: typeof i.waterResistant === 'boolean' ? i.waterResistant : undefined,
      seasons: SEASONS.filter((s) => list(i.seasons).includes(s)),
      favorite: i.favorite === true,
      createdAt: isNumber(i.createdAt) ? i.createdAt : Date.now(),
    }),
    uid: i.uid,
    ...(isNumber(i.photoAt) ? { photoAt: i.photoAt } : {}),
    ...(i.away === true ? { away: true } : {}),
    ...(i.stored === true ? { stored: true } : {}),
    ...(i.wanted === true ? { wanted: true } : {}),
    ...(isPrice(i.price) ? { price: i.price } : {}),
    ...(typeof i.note === 'string' ? { note: i.note.slice(0, MAX_NOTE) } : {}),
    ...(isNumber(i.shopAt) ? { shopAt: i.shopAt } : {}),
    ...(isSpecial(i.kind) ? { kind: i.kind } : {}),
  };
}

function repairProfile(p: Partial<Record<keyof UserProfile, unknown>>): UserProfile {
  const place = p.location as Partial<GeoLocation> | null | undefined;
  return {
    ...emptyProfile(),
    skinTone: isNumber(p.skinTone) ? p.skinTone : null,
    undertone: oneOf(UNDERTONES, p.undertone) ?? null,
    favoriteColors: list(p.favoriteColors).filter(isNumber),
    avoidColors: list(p.avoidColors).filter(isNumber),
    temperatureUnit: oneOf(['CELSIUS', 'FAHRENHEIT'] as const, p.temperatureUnit) ?? loadProfile().temperatureUnit,
    location: place && typeof place.name === 'string' && isNumber(place.latitude) && isNumber(place.longitude) ? (place as GeoLocation) : null,
    onboardingComplete: p.onboardingComplete === true,
  };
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
  // Checked before anything is replaced: one unusable record would break every screen.
  const usable =
    data.items.every((i) => i && CATEGORIES.includes(i.category) && Number.isInteger(i.id) && i.id > 0 && Array.isArray(i.colors)) &&
    [...(data.outfits ?? []), ...(data.wears ?? []), ...(data.ratings ?? [])].every((r) => Array.isArray(r?.itemIds));
  if (!usable) throw new Error(DAMAGED);
  const photos: StoredImage[] = [];
  try {
    for (const [id, url] of Object.entries(data.images ?? {})) photos.push(await imageRecord(id, await dataUrlToBlob(url)));
  } catch {
    throw new Error(DAMAGED);
  }
  const d = await db();
  // Sync: what the import replaces is deleted on the account too; everything imported is pushed.
  // One transaction: if anything fails (e.g. the disk is full), the wardrobe stays as it was.
  const tx = d.transaction(['items', 'images', 'outfits', 'wears', 'ratings', 'pending'], 'readwrite');
  try {
    const before: { table: SyncTable; uid: string }[] = [];
    let newest = 0;
    for (const table of SYNC_TABLES) {
      for (const r of await tx.objectStore(table).getAll()) {
        if (r.uid) before.push({ table, uid: r.uid });
        newest = Math.max(newest, r.modifiedAt ?? 0);
      }
    }
    // Deletions not pushed yet are still owed to the account.
    for (const p of await tx.objectStore('pending').getAll()) {
      if (p.deleted) before.push({ table: p.table, uid: p.uid });
      newest = Math.max(newest, p.modifiedAt);
    }
    const now = nextEditTime(newest);
    const withSync = <T extends { uid?: string }>(r: T): T => ({ ...r, uid: syncId(r.uid), modifiedAt: now });
    const there = new Set(photos.map((p) => p.id));
    const items = data.items.map(repairItem).map(withSync).map(({ shopAt = 0, ...i }): ClothingItem =>
      // As if made now, or the other devices of the account would think they have it.
      shopAt > 0 && there.has(cutoutId(i.imageId)) ? { ...i, shopAt: now } : shopAt < 0 ? { ...i, shopAt: -1 } : i);
    const used = new Set(items.flatMap((i) => [i.imageId, cutoutId(i.imageId)]));
    const known = new Set(items.map((i) => i.id));
    const withItems = <T extends { itemIds: number[] }>(r: T): T => ({ ...r, itemIds: r.itemIds.filter((id) => known.has(id)) });
    const outfits = (data.outfits ?? []).map(withItems).filter((o) => o.itemIds.length).map(withSync);
    const wears = (data.wears ?? []).map(withItems).filter((w) => w.itemIds.length && /^\d{4}-\d{2}-\d{2}$/.test(w.date)).map(withSync);
    const ratings = (data.ratings ?? [])
      .filter((r) => typeof r.liked === 'boolean' && r.itemIds.length && r.itemIds.every((id) => known.has(id)))
      .map((r) => withSync({ ...r, occasion: oneOf(FORMALITIES, r.occasion) ?? null }));
    const kept = new Set([...items, ...outfits, ...wears, ...ratings].map((r) => r.uid));
    const waiting = await Promise.all(waitingPhotos().map((id) => tx.objectStore('images').get(id))); // not in the wardrobe yet: they stay
    for (const s of ['items', 'images', 'outfits', 'wears', 'ratings', 'pending'] as const) await tx.objectStore(s).clear();
    namesBefore.clear(); // they belong to the numbers of other clothes
    for (const p of [...waiting, ...photos.filter((p) => used.has(p.id))]) if (p) await tx.objectStore('images').put(p);
    for (const it of items) {
      await tx.objectStore('items').put(it);
      await pendingTx(tx, 'items', it.uid, false, now, true, (it.shopAt ?? 0) > 0);
    }
    for (const o of outfits) {
      await tx.objectStore('outfits').put(o);
      await pendingTx(tx, 'outfits', o.uid, false, now);
    }
    for (const w of wears) {
      await tx.objectStore('wears').put(w);
      await pendingTx(tx, 'wears', w.uid, false, now);
    }
    for (const r of ratings) {
      await tx.objectStore('ratings').put(r);
      await pendingTx(tx, 'ratings', r.uid, false, now);
    }
    for (const r of before) if (!kept.has(r.uid)) await pendingTx(tx, r.table, r.uid, true, now);
    await tx.done;
  } catch (e) {
    tx.done.catch(() => undefined);
    try {
      tx.abort();
    } catch {
      /* already aborted */
    }
    console.error(e);
    throw new Error((e as Error)?.name === 'QuotaExceededError' ? "There isn't enough space on this device for the backup. Nothing was changed." : DAMAGED);
  }
  writeJsonValue(WEEK_KEY, null); // the numbers in the plan may now belong to other items
  writeJsonValue(TRIP_KEY, null);
  const ids = new Map(data.items.map((i) => [i.uid, i.id]));
  const idOf = (uid: string) => (uid ? ids.get(uid) : undefined);
  if (data.week) applyWeek(data.week, idOf);
  applyTrip(data.trip, idOf);
  if (data.profile) saveProfile(repairProfile(data.profile));
  notify();
  return data.items.length;
}
