// Shop-style pictures: an image model redraws a piece as in an online shop (supabase/functions/shop-photo). For those with
// an account it happens by itself to every piece they add, unless they switch it off (asked for by the user; before, one
// had to find the switch). By itself only the piece that was cut out on the device is sent. Where the app cannot cut it
// out cleanly the model does better with the photo, but that is sent only after showing it and asking, or once the user
// said so for all.
// The drawn picture takes the place of the cut-out; the photo is kept, and the cut-out can be made again from it.
import { useSyncExternalStore } from 'react';
import type { ClothingItem } from '../engine/model';
import { allCutouts, allItems, checkRoom, cutoutId, getFlag, getImage, isFull, readJsonValue, setFlag, setShopAt, writeJsonValue } from '../data/db';
import { canCutOut, cutOut } from '../image/cutoutClient';
import { accountState, callFunction } from '../sync/account';
import { holdReload } from './reload';
import { cielab, drawnFrom, leftToDraw, lookOf, lookOfColours, markOf, sameLook, type Mark, type Marks } from './shopRules';
import { changeCutout } from './store';

const ON_KEY = 'wm.shopPictures';
const MARKS_KEY = 'wm.shopMarks';
const SINCE_KEY = 'wm.shopSince';
const ASK_KEY = 'wm.shopAsk';
const WHOLE_KEY = 'wm.shopWhole';
const HERE_KEY = 'wm.shopHere';
/** Longest edge of what is sent: the service takes no more. */
const SENT_EDGE = 500;

const choice = () => {
  try {
    return localStorage.getItem(ON_KEY);
  } catch {
    return null;
  }
};
export const shopOn = () => choice() !== '0';
/** Since when pieces are drawn by themselves: the first time this version was open. Older ones wait until they are asked for. */
export function shopSince(): number {
  const known = readJsonValue<number>(SINCE_KEY);
  if (known == null) writeJsonValue(SINCE_KEY, Date.now());
  return known ?? Date.now();
}
/** Pieces whose photo was taken with this device. The others are left to the device they came from, or both would draw them. */
const here = () => readJsonValue<string[]>(HERE_KEY) ?? [];
export const addedHere = (imageIds: string[]) => writeJsonValue(HERE_KEY, [...new Set([...here(), ...imageIds])]);
export const isFromHere = (imageId: string) => here().includes(imageId);
/** That device may have been closed in the middle of it. */
const LEAVE_MS = 60 * 60_000;
const ours = (i: ClothingItem, mine = here()) => mine.includes(i.imageId) || Date.now() - i.createdAt > LEAVE_MS;
const from = () => drawnFrom(choice(), shopSince());
/** The older pieces that stay as they are until asked for, of those for which there [canBe] a cut-out. */
export const olderPieces = (items: ClothingItem[], canBe: (imageId: string) => boolean) => (choice() == null ? leftToDraw(items, canBe, marks()).filter((i) => i.createdAt < from() && ours(i)) : []);

/** Pieces that could not be cut out: their whole photo is sent only if the user agrees. */
const asks = () => readJsonValue<string[]>(ASK_KEY) ?? [];
export function askAbout(imageId: string) {
  if (!asks().includes(imageId)) writeJsonValue(ASK_KEY, [...asks(), imageId]);
  tell();
}
export function stopAsking(imageIds: string[]) {
  writeJsonValue(ASK_KEY, asks().filter((id) => !imageIds.includes(id)));
  tell();
}
export const toAsk = (items: ClothingItem[]) => items.filter((i) => i.createdAt >= from() && asks().includes(i.imageId) && !shopMark(i));
/** Those the app could not cut out, whether or not there are to be shop pictures. */
export const notCut = (items: ClothingItem[]) => items.filter((i) => asks().includes(i.imageId) && !shopMark(i));
/** The user agreed to whole photos being sent without asking each time. */
export const wholeAllowed = () => getFlag(WHOLE_KEY);
export const allowWhole = () => setFlag(WHOLE_KEY, true);
const marks = () => readJsonValue<Marks>(MARKS_KEY) ?? {};
export const shopMark = (item: ClothingItem) => markOf(item, marks());
async function setMark(imageId: string, mark?: Mark) {
  writeJsonValue(MARKS_KEY, { ...marks(), [imageId]: mark === 'refused' ? mark : undefined });
  if (mark !== 'refused') await setShopAt(imageId, mark ?? 'none');
  tell();
}
/** Its cut-out is new: it may be drawn (again), also if that was refused. */
export const forgetRefusal = (imageId: string) => { if (marks()[imageId]) writeJsonValue(MARKS_KEY, { ...marks(), [imageId]: undefined }); };
/** The same when the user made the cut-out: it takes the place of a drawn one, and of the wish to have none. */
export const forgetShopPicture = (imageId: string) => setMark(imageId);

/** Earlier versions kept this on the device only: pictures drawn then reach the other devices too. */
export async function shareOldMarks(): Promise<void> {
  const old = marks();
  if (!Object.values(old).some((m) => m === 'made' || m === 'own')) return;
  const cuts = await allCutouts();
  for (const i of await allItems()) {
    const mark = old[i.imageId];
    if (i.shopAt == null && (mark === 'own' || (mark === 'made' && cuts.has(cutoutId(i.imageId))))) await setShopAt(i.imageId, mark);
  }
  writeJsonValue(MARKS_KEY, Object.fromEntries(Object.entries(old).filter(([, m]) => m === 'refused')));
}

/** [left]: how many pieces are still to be drawn, [stopped]: why no more are drawn for now. */
export interface Drawing { left: number; stopped: 'today' | 'failed' | 'full' | null }
let now: Drawing = { left: 0, stopped: null };
export const drawingNow = () => now;
let version = 0;
const listeners = new Set<() => void>();
function tell(change: Partial<Drawing> = {}) {
  now = { ...now, ...change };
  version++;
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export function useDrawing(): Drawing {
  useSyncExternalStore(subscribe, () => version);
  return now;
}

function canvas(w: number, h: number) {
  const c = new OffscreenCanvas(w, h);
  return c.getContext('2d', { willReadFrequently: true })!;
}
/** The piece (or the photo) on white, as small as the service wants it. */
async function toSend(cut: Blob): Promise<Blob> {
  const image = await createImageBitmap(cut);
  const scale = Math.min(1, (SENT_EDGE - 30) / Math.max(image.width, image.height));
  const [w, h] = [image.width * scale, image.height * scale];
  const c = canvas(SENT_EDGE, SENT_EDGE);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, SENT_EDGE, SENT_EDGE);
  c.imageSmoothingQuality = 'high';
  c.drawImage(image, (SENT_EDGE - w) / 2, (SENT_EDGE - h) / 2, w, h);
  image.close();
  return c.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.93 });
}
/** The average colour of a cut-out piece. */
async function averageLook(cut: Blob) {
  const image = await createImageBitmap(cut);
  const c = canvas(64, 64);
  c.drawImage(image, 0, 0, 64, 64);
  image.close();
  const { data } = c.getImageData(0, 0, 64, 64);
  const sum = { l: 0, a: 0, b: 0 };
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 220) continue; // the shadow
    const x = cielab(data[i], data[i + 1], data[i + 2]);
    sum.l += x.l; sum.a += x.a; sum.b += x.b; n++;
  }
  return { l: sum.l / n, a: sum.a / n, b: sum.b / n };
}

/** What the model would get. [whole]: the photo with what is around the piece, because that could not be cleanly cut out. */
export interface Sent { picture: Blob; whole: boolean }
export async function whatIsSent(item: ClothingItem): Promise<Sent | null> {
  const own = await getImage(cutoutId(item.imageId));
  if (own) return { picture: own, whole: false };
  const photo = await getImage(item.imageId);
  if (!photo) return null;
  const cut = await cutOut(photo);
  return cut ? { picture: cut, whole: false } : { picture: photo, whole: true };
}

type Outcome = 'made' | 'refused' | 'today' | 'gone';
/** Throws when the service cannot be reached, or the device is full: then it is not asked, for a picture that cannot be kept costs one of the day's too. */
async function draw(item: ClothingItem, { picture, whole }: Sent): Promise<Outcome> {
  const id = item.imageId;
  await checkRoom();
  const form = new FormData();
  const { kind, colour } = lookOf(item);
  form.set('kind', kind);
  form.set('colour', colour);
  form.set('photo', new File([await toSend(picture)], 'piece.jpg', { type: 'image/jpeg' }));
  const answer = await callFunction('shop-photo', form);
  if (answer.status === 429) return 'today';
  if (answer.status === 422) return 'refused';
  if (!answer.ok) throw new Error(`shop-photo ${answer.status}`);
  const drawn = await cutOut(await answer.blob(), 'drawn');
  const own = whole ? lookOfColours(item) : await averageLook(picture);
  if (!drawn || (own && !sameLook(own, await averageLook(drawn)))) return 'refused';
  if (!(await getImage(id))) return 'gone'; // deleted, or its photo was changed
  await changeCutout(id, drawn);
  return 'made';
}

const ready = () => canCutOut() && navigator.onLine && accountState().user != null;
let running = false;
/** Something became ready to draw while it was busy, perhaps just after it had looked. */
let again = false;
/** The day on which there were no more: no use asking for every piece. */
let enough = '';
const day = () => new Date().toISOString().slice(0, 10); // as the service counts
/** How often a piece failed since the app was opened. It is left alone until the next round, so that the others get theirs. */
const failures = new Map<string, number>();
let round = 1;
/** A piece that fails this often is the trouble itself: each time costs one of the day's pictures. */
const MOST_TRIES = 3;
/** So many failures in a row, and it is the service that is down. */
const DOWN_AFTER = 2;
/** Draws what is still to be drawn, one after the other, unless the user does not want that. Goes on the next time the app opens. */
export async function drawShopPictures(): Promise<void> {
  if (running) again = true;
  if (running || enough === day() || !shopOn() || !ready()) return;
  running = true;
  again = false;
  try {
    await inTurn(drawAll);
  } catch {
    running = false; // another window has been at it for long
  }
}
/** One window at a time: the app and the website may both be open. */
const inTurn = (run: () => Promise<void>): Promise<unknown> => (navigator.locks ? navigator.locks.request('wm-shop-pictures', { signal: AbortSignal.timeout(TURN_MS) }, run) : run());
const TURN_MS = 10 * 60_000;
async function drawAll(): Promise<void> {
  const release = holdReload();
  let stopped: Drawing['stopped'] = null;
  let inRow = 0;
  try {
    while (shopOn() && ready()) {
      const [items, cuts] = [await allItems(), await allCutouts()];
      const has = (id: string) => cuts.has(cutoutId(id));
      const known = marks();
      const whole = wholeAllowed() ? toAsk(items).filter((i) => !has(i.imageId)) : [];
      const left = [...leftToDraw(items, has, known, from()), ...whole].filter((i) => ours(i) && (failures.get(i.imageId) ?? 0) < Math.min(round, MOST_TRIES));
      const item = left[0];
      tell({ left: left.length, stopped });
      if (!item) {
        writeJsonValue(HERE_KEY, here().filter((id) => !items.some((i) => i.imageId === id && markOf(i, known))).slice(-500)); // one added this moment may not be in [items]
        writeJsonValue(MARKS_KEY, Object.fromEntries(Object.entries(known).filter(([id]) => items.some((i) => i.imageId === id)))); // not of pieces that are gone
        break;
      }
      const asked = whole.includes(item);
      let outcome: Outcome;
      try {
        const picture = await getImage(asked ? item.imageId : cutoutId(item.imageId));
        outcome = picture ? await draw(item, { picture, whole: asked }) : 'gone';
        inRow = 0;
      } catch (e) {
        stopped = isFull(e) ? 'full' : 'failed';
        if (stopped === 'full') break;
        failures.set(item.imageId, (failures.get(item.imageId) ?? 0) + 1);
        if (++inRow >= DOWN_AFTER) break;
        continue;
      }
      if (outcome === 'today') {
        stopped = 'today';
        enough = day();
        break;
      }
      if (asked) stopAsking([item.imageId]);
      if (outcome === 'gone') failures.set(item.imageId, MOST_TRIES); // never the same one over and over
      else await setMark(item.imageId, outcome);
    }
  } catch {
    stopped = 'failed';
  } finally {
    running = false;
    release();
    tell({ left: 0, stopped });
    if (again && stopped !== 'today' && stopped !== 'full') void drawShopPictures();
  }
}

const AGAIN_EVERY_MS = 10 * 60_000;
/** Goes on when the connection is back, and on coming back to an app that stayed open: on a phone it may for days. */
export function drawOnReturn(page: Document = document, win: Window = window, clock = Date.now) {
  let last = clock();
  const goOn = () => {
    last = clock();
    round++;
    void drawShopPictures();
  };
  win.addEventListener('online', goOn);
  page.addEventListener('visibilitychange', () => { if (page.visibilityState === 'visible' && clock() - last >= AGAIN_EVERY_MS) goOn(); });
}

export function setShopOn(on: boolean) {
  setFlag(ON_KEY, on);
  tell({ stopped: null });
  void drawShopPictures();
}

/** Draws one piece because the user asks for it, whatever was decided about it before. */
export async function drawOne(item: ClothingItem, sent: Sent): Promise<Outcome> {
  const outcome = await draw(item, sent);
  if (outcome === 'made' || outcome === 'refused') {
    stopAsking([item.imageId]);
    await setMark(item.imageId, outcome);
  }
  return outcome;
}
/** The user wiped something off the picture. It is kept as a drawn one is: on every device of the account, and never drawn over. */
export async function keepTouchedUp(imageId: string, picture: Blob): Promise<void> {
  await changeCutout(imageId, picture);
  stopAsking([imageId]);
  await setMark(imageId, 'made');
}
/** The [picture] that [item] had, with what was known about it then. */
export async function bringPictureBack(item: ClothingItem, picture: Blob): Promise<void> {
  await changeCutout(item.imageId, picture);
  await setMark(item.imageId, item.shopAt ? shopMark(item) : undefined);
}
/** Back to the user's own photo, without its background if that can be done cleanly. */
export async function backToPhoto(item: ClothingItem): Promise<void> {
  const photo = await getImage(item.imageId);
  const cut = photo ? await cutOut(photo) : null;
  await setMark(item.imageId, 'own'); // first, so that it is not drawn again
  await changeCutout(item.imageId, cut);
}
