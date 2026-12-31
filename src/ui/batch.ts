// Many photos added at once. They wait here, each with what is known about it, until the user has said what they are.
// The photos are stored as they arrive and the rest is remembered, so nothing is lost when the app closes.
import { useSyncExternalStore } from 'react';
import type { Category, ClothingItem } from '../engine/model';
import { WAITING_KEY, addItems, dropPhotos, keepPhoto, onChange, readJsonValue, storedAlready, writeJsonValue } from '../data/db';
import { importPhoto } from '../image/photo';
import { engine } from '../worker/client';
import { Draft, emptyDraft, type ItemDraft } from './draft';
import { holdReload } from './reload';

/** A photo waiting to become an item. [id] is the photo's, and stays so in the wardrobe. */
export interface Piece { id: string; draft: ItemDraft }
export interface Arriving { done: number; of: number }

let list: Piece[] = readJsonValue<Piece[]>(WAITING_KEY) ?? [];
let arriving: Arriving | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));

function update(change: (l: Piece[]) => Piece[]) {
  list = change(pieces());
  writeJsonValue(WAITING_KEY, list.length ? list : null);
  tell();
}
/** As stored: another tab may have changed it, or the device was emptied. */
export function pieces(): Piece[] {
  const now = readJsonValue<Piece[]>(WAITING_KEY) ?? [];
  if (JSON.stringify(now) !== JSON.stringify(list)) list = now;
  return list;
}
onChange(() => { pieces(); tell(); });

export const usePieces = () => useSyncExternalStore(subscribe, () => list);
export const useArriving = () => useSyncExternalStore(subscribe, () => arriving);

export interface Missed { unopened: number; noRoom: number }
let queue: File[] = [];
let running: Promise<Missed> | null = null;
/** Takes [files] in, one after the other, also while other screens are open. Resolves when all have arrived. */
export function addPhotos(files: File[]): Promise<Missed> {
  queue.push(...files);
  arriving = { done: arriving?.done ?? 0, of: (arriving?.of ?? 0) + files.length };
  tell();
  running ??= takeIn().finally(() => (running = null));
  return running;
}

async function takeIn(): Promise<Missed> {
  const release = holdReload();
  const ask = (e: BeforeUnloadEvent) => e.preventDefault(); // what has not arrived would be missing
  globalThis.addEventListener?.('beforeunload', ask);
  const missed: Missed = { unopened: 0, noRoom: 0 };
  while (queue.length) {
    const photo = await importPhoto(queue.shift()!).catch(() => null);
    if (!photo) missed.unopened++;
    else {
      const { pixels, width, height } = photo.analysis;
      const colors = await engine.extractColors(pixels, width, height).catch(() => []);
      const id = await keepPhoto(photo.jpeg).catch(() => null);
      if (id) update((l) => [...l, { id, draft: Draft.withExtracted(emptyDraft(), colors) }]);
      else {
        missed.noRoom += 1 + queue.length; // the device is full: the others would not fit either
        queue = [];
      }
    }
    arriving = { ...arriving!, done: arriving!.done + 1 };
    tell();
  }
  arriving = null;
  globalThis.removeEventListener?.('beforeunload', ask);
  release();
  tell();
  return missed;
}

export const changeDraft = (id: string, change: (d: ItemDraft) => ItemDraft) => update((l) => l.map((p) => (p.id === id ? { ...p, draft: change(p.draft) } : p)));
export const setKind = (ids: string[], kind: Category) => update((l) => l.map((p) => (ids.includes(p.id) ? { ...p, draft: Draft.withCategory(p.draft, kind) } : p)));

export async function removePieces(ids: string[]) {
  update((l) => l.filter((p) => !ids.includes(p.id)));
  await dropPhotos(ids);
}

/** Puts everything that has a kind into the wardrobe, all of it or nothing, and returns the new items. */
export async function savePieces(): Promise<ClothingItem[]> {
  const ready = pieces().filter((p) => p.draft.category);
  const items = await addItems(ready.map((p) => ({ ...Draft.toItem(p.draft), imageId: p.id })));
  update((l) => l.filter((p) => !ready.some((r) => r.id === p.id)));
  return items;
}

/** Forgets what cannot be added any more: already in the wardrobe, or without its photo. */
export async function tidy() {
  const ids = pieces().map((p) => p.id);
  if (!ids.length) return;
  const { photos, items } = await storedAlready(ids);
  if (ids.some((id) => !photos.has(id) || items.has(id))) update((l) => l.filter((p) => !ids.includes(p.id) || (photos.has(p.id) && !items.has(p.id))));
}
