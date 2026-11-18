// Browser storage: IndexedDB for items, photos (Blobs) and saved outfits; localStorage for the profile,
// the weather cache and small UI flags. Nothing leaves the browser.
import { openDB, type IDBPDatabase } from 'idb';
import { emptyProfile, type ClothingItem, type SavedOutfit, type UserProfile, type WeatherSnapshot } from '../engine/model';

const DB_NAME = 'wardrobe-match';
const DB_VERSION = 1;

interface Schema {
  items: { key: number; value: ClothingItem };
  images: { key: string; value: { id: string; blob: Blob } };
  outfits: { key: number; value: SavedOutfit };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

export function db(): Promise<IDBPDatabase<Schema>> {
  if (!dbp) {
    dbp = openDB<Schema>(DB_NAME, DB_VERSION, {
      upgrade(d) {
        d.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('images', { keyPath: 'id' });
        d.createObjectStore('outfits', { keyPath: 'id', autoIncrement: true });
      },
    });
  }
  return dbp;
}

const listeners = new Set<() => void>();
export const onChange = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const notify = () => listeners.forEach((l) => l());

// ---------------------------------------------------------------- items

export async function allItems(): Promise<ClothingItem[]> {
  const items = await (await db()).getAll('items');
  return items.sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
}

export async function getItem(id: number): Promise<ClothingItem | undefined> {
  return (await db()).get('items', id);
}

export async function addItem(item: ClothingItem, photo: Blob): Promise<number> {
  const d = await db();
  const imageId = item.imageId || crypto.randomUUID();
  const tx = d.transaction(['items', 'images'], 'readwrite');
  await tx.objectStore('images').put({ id: imageId, blob: photo });
  const { id: _omit, ...rest } = item;
  void _omit;
  // In-line key with a key generator: IndexedDB assigns `id` and writes it into the stored record.
  const id = (await tx.objectStore('items').add({ ...rest, imageId } as ClothingItem)) as number;
  await tx.done;
  notify();
  return id;
}

export async function updateItem(item: ClothingItem): Promise<void> {
  await (await db()).put('items', item);
  notify();
}

export async function deleteItem(id: number): Promise<void> {
  const d = await db();
  const item = await d.get('items', id);
  const tx = d.transaction(['items', 'images', 'outfits'], 'readwrite');
  await tx.objectStore('items').delete(id);
  if (item?.imageId) await tx.objectStore('images').delete(item.imageId);
  // Saved outfits lose the deleted garment (they may become incomplete), as on Android.
  let cursor = await tx.objectStore('outfits').openCursor();
  while (cursor) {
    const o = cursor.value;
    if (o.itemIds.includes(id)) {
      const rest = o.itemIds.filter((x: number) => x !== id);
      if (rest.length) await cursor.update({ ...o, itemIds: rest });
      else await cursor.delete();
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  notify();
}

export async function getImage(imageId: string): Promise<Blob | undefined> {
  return (await (await db()).get('images', imageId))?.blob;
}

// ---------------------------------------------------------------- outfits

export async function allSavedOutfits(): Promise<SavedOutfit[]> {
  return (await (await db()).getAll('outfits')).sort((a, b) => b.createdAt - a.createdAt);
}

export async function toggleSavedOutfit(itemIds: number[]): Promise<void> {
  const d = await db();
  const key = [...itemIds].sort((a, b) => a - b).join('-');
  const existing = (await d.getAll('outfits')).find((o) => [...o.itemIds].sort((a, b) => a - b).join('-') === key);
  if (existing) await d.delete('outfits', existing.id);
  else await d.add('outfits', { itemIds, name: null, createdAt: Date.now() } as unknown as SavedOutfit);
  notify();
}

// ---------------------------------------------------------------- profile & small values

const PROFILE_KEY = 'wm.profile';
const WEATHER_KEY = 'wm.weather';
export const PROMPT_KEY = 'wm.profilePromptDismissed';

function readJson<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: keep in memory only */
  }
}

export function loadProfile(): UserProfile {
  return { ...emptyProfile(), ...(readJson<UserProfile>(PROFILE_KEY) ?? {}) };
}
export function saveProfile(p: UserProfile) {
  writeJson(PROFILE_KEY, p);
  notify();
}

export interface StoredWeather {
  fetched: WeatherSnapshot | null;
  override: WeatherSnapshot | null;
}
export function loadWeather(): StoredWeather {
  return readJson<StoredWeather>(WEATHER_KEY) ?? { fetched: null, override: null };
}
export function saveWeather(w: StoredWeather) {
  writeJson(WEATHER_KEY, w);
  notify();
}

export function getFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
export function setFlag(key: string, v: boolean) {
  try {
    localStorage.setItem(key, v ? '1' : '0');
  } catch {
    /* ignore */
  }
  notify();
}

// ---------------------------------------------------------------- persistence

/** Asks the browser not to evict our storage. Returns the resulting state. */
export async function requestPersistence(): Promise<'persisted' | 'best-effort' | 'unsupported'> {
  try {
    if (!navigator.storage?.persist) return 'unsupported';
    if (await navigator.storage.persisted()) return 'persisted';
    return (await navigator.storage.persist()) ? 'persisted' : 'best-effort';
  } catch {
    return 'unsupported';
  }
}

export async function clearAll(): Promise<void> {
  const d = await db();
  const tx = d.transaction(['items', 'images', 'outfits'], 'readwrite');
  await Promise.all([tx.objectStore('items').clear(), tx.objectStore('images').clear(), tx.objectStore('outfits').clear()]);
  await tx.done;
}
