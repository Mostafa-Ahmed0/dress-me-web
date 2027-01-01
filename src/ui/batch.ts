// Many photos added at once. They wait here, each with what is known about it, until the user has said what they are.
// The photos are stored as they arrive and the rest is remembered, so nothing is lost when the app closes.
import { useSyncExternalStore } from 'react';
import type { Kind, ClothingItem } from '../engine/model';
import { WAITING_KEY, addItems, dropPhotos, getImage, keepPhoto, onChange, photoSizes, readJsonValue, samePhoto, storedAlready, writeJsonValue } from '../data/db';
import { splitPhoto } from '../image/cutoutClient';
import { importPhoto } from '../image/photo';
import { engine } from '../worker/client';
import { Draft, emptyDraft, type ItemDraft } from './draft';
import { lookAt, sureKind, type Look } from './looks';
import { holdReload } from './reload';

/** A photo waiting to become an item. [id] is the photo's, and stays so in the wardrobe. [looks]: the app's guess; null if it has none, missing until it has looked. */
export interface Piece { id: string; draft: ItemDraft; looks?: Look }
export interface Arriving { done: number; of: number }

let list: Piece[] = readJsonValue<Piece[]>(WAITING_KEY) ?? [];
let arriving: Arriving | null = null;
let looking: Promise<void> | null = null;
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
export const useLooking = () => useSyncExternalStore(subscribe, () => looking != null);

/** Photos that were not taken in. [known]: the app has them already. */
export interface Missed { unopened: number; noRoom: number; known: number }
export function missedText({ unopened, noRoom, known }: Missed): string {
  const photos = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);
  return [
    known && `${photos(known)} ${known === 1 ? 'was left out: you added it before.' : 'were left out: you added them before.'}`,
    unopened && `${photos(unopened)} couldn't be opened.`,
    noRoom && `${photos(noRoom)} couldn't be stored: this device is full.`,
  ].filter(Boolean).join(' ');
}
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
  const missed: Missed = { unopened: 0, noRoom: 0, known: 0 };
  const sizes = await photoSizes().catch(() => new Map<number, string[]>());
  // The same file gives the same bytes again. Two photos of the same thing differ.
  const isKnown = async (photo: Blob) => {
    for (const id of sizes.get(photo.size) ?? []) if (await samePhoto(id, photo)) return true;
    return false;
  };
  while (queue.length) {
    const photo = await importPhoto(queue.shift()!).catch(() => null);
    if (!photo) missed.unopened++;
    else if (await isKnown(photo.jpeg).catch(() => false)) missed.known++;
    else {
      const { pixels, width, height } = photo.analysis;
      const colors = await engine.extractColors(pixels, width, height).catch(() => []);
      const id = await keepPhoto(photo.jpeg).catch(() => null);
      if (id) {
        sizes.set(photo.jpeg.size, [...(sizes.get(photo.jpeg.size) ?? []), id]);
        update((l) => [...l, { id, draft: Draft.withExtracted(emptyDraft(), colors) }]);
      } else {
        missed.noRoom += 1 + queue.length; // the device is full: the others would not fit either
        queue = [];
      }
    }
    arriving = { ...arriving!, done: arriving!.done + 1 };
    tell();
  }
  void lookAtPhotos();
  arriving = null;
  globalThis.removeEventListener?.('beforeunload', ask);
  release();
  tell();
  return missed;
}

/** Guesses what is on the photos that wait, one after the other. What it cannot do now, such as offline, is left for the next time. */
export function lookAtPhotos(): Promise<void> {
  if (looking) return looking;
  const done = new Set<string>(); // also when the answer could not be stored
  const next = () => pieces().find((p) => p.looks === undefined && !p.draft.category && !done.has(p.id));
  if (!next()) return Promise.resolve();
  looking = (async () => {
    for (let p = next(); p; p = next()) {
      const { id, draft } = p;
      done.add(id);
      const photo = await getImage(id);
      const looks = photo ? await lookAt(photo, draft.colors, (better) => changeDraft(id, (d) => Draft.withExtracted(d, better))) : null;
      update((l) => l.map((x) => (x.id === id ? { ...x, looks } : x)));
    }
  })().catch(() => undefined).finally(() => { looking = null; tell(); });
  tell();
  return looking;
}

/** The pieces not sorted yet of which the app is sure what they are. */
export const sortable = (l: Piece[]) => new Map(l.flatMap((p): [string, Kind][] => {
  const kind = p.draft.category ? null : sureKind(p.looks);
  return kind ? [[p.id, kind]] : [];
}));
/** A kind for each piece; null takes it away again. */
export const setKinds = (kinds: Map<string, Kind | null>) => update((l) => l.map((p) => {
  const kind = kinds.get(p.id);
  return kind === undefined ? p : { ...p, draft: kind ? Draft.withCategory(p.draft, kind) : { ...p.draft, category: null } };
}));

export const changeDraft = (id: string, change: (d: ItemDraft) => ItemDraft) => update((l) => l.map((p) => (p.id === id ? { ...p, draft: change(p.draft) } : p)));
export const setKind = (ids: string[], kind: Kind) => update((l) => l.map((p) => (ids.includes(p.id) ? { ...p, draft: Draft.withCategory(p.draft, kind) } : p)));

/** Makes a photo of its own of each piece on [photo], and adds them. False if they can't be told apart or are not [wanted] any more. Throws if it could not look. */
export async function addEach(photo: Blob, wanted = () => true): Promise<boolean> {
  const each = await splitPhoto(photo);
  if (each.length < 2 || !wanted()) return false;
  const missed = await addPhotos(each.map((b, i) => new File([b], `piece-${i + 1}.jpg`, { type: 'image/jpeg' })));
  if (missed.noRoom) throw new DOMException('', 'QuotaExceededError');
  return true;
}
/** The same for photos that wait: their pieces take their place. Returns how many were left whole. */
export async function splitPieces(ids: string[]): Promise<number> {
  let whole = 0;
  for (const id of ids) {
    const photo = await getImage(id);
    if (photo && (await addEach(photo))) await removePieces([id]);
    else {
      whole++;
      update((l) => l.map((p) => (p.id === id ? { ...p, looks: null } : p)));
    }
  }
  return whole;
}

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
