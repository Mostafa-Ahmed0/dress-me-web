// Shop-style pictures: an image model redraws a piece as in an online shop (supabase/functions/shop-photo). Only for
// those who ask for it and have an account. Only the piece that was cut out on the device is sent, never the photo.
// The drawn picture takes the place of the cut-out; the photo is kept, and the cut-out can be made again from it.
import { useSyncExternalStore } from 'react';
import type { ClothingItem } from '../engine/model';
import { allCutouts, allItems, cutoutId, getFlag, getImage, readJsonValue, setFlag, writeJsonValue } from '../data/db';
import { canCutOut, cutOut } from '../image/cutoutClient';
import { accountState, callFunction } from '../sync/account';
import { holdReload } from './reload';
import { cielab, lookOf, nextToDraw, sameLook, type Mark, type Marks } from './shopRules';
import { changeCutout } from './store';

const ON_KEY = 'wm.shopPictures';
const MARKS_KEY = 'wm.shopMarks';
/** Longest edge of what is sent: the service takes no more. */
const SENT_EDGE = 500;

export const shopOn = () => getFlag(ON_KEY);
const marks = () => readJsonValue<Marks>(MARKS_KEY) ?? {};
export const shopMark = (imageId: string) => marks()[imageId];
function setMark(imageId: string, mark?: Mark) {
  writeJsonValue(MARKS_KEY, { ...marks(), [imageId]: mark });
  tell();
}
/** Its cut-out is new: it may be drawn (again). */
export const forgetShopPicture = (imageId: string) => { if (shopMark(imageId)) setMark(imageId); };

/** [left]: how many pieces are still to be drawn, [stopped]: why no more are drawn for now. */
export interface Drawing { left: number; stopped: 'today' | 'failed' | null }
let now: Drawing = { left: 0, stopped: null };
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
/** The cut-out piece on white, as small as the service wants it. */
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

/** The piece without its background, as it would be sent: to be looked at first if the app was not sure of it. */
export async function whatIsSent(item: ClothingItem): Promise<Blob | null> {
  const own = await getImage(cutoutId(item.imageId));
  if (own) return own;
  const photo = await getImage(item.imageId);
  return photo ? cutOut(photo, true) : null;
}

type Outcome = 'made' | 'refused' | 'today' | 'gone';
/** Throws when the service cannot be reached. */
async function draw(item: ClothingItem): Promise<Outcome> {
  const id = item.imageId;
  const own = await getImage(cutoutId(id));
  if (!own) return 'gone';
  const form = new FormData();
  const { kind, colour } = lookOf(item);
  form.set('kind', kind);
  form.set('colour', colour);
  form.set('photo', new File([await toSend(own)], 'piece.jpg', { type: 'image/jpeg' }));
  const answer = await callFunction('shop-photo', form);
  if (answer.status === 429) return 'today';
  if (answer.status === 422) return 'refused';
  if (!answer.ok) throw new Error(`shop-photo ${answer.status}`);
  const drawn = await cutOut(await answer.blob());
  if (!drawn || !sameLook(await averageLook(own), await averageLook(drawn))) return 'refused';
  if (!(await allCutouts()).has(cutoutId(id))) return 'gone'; // the piece was deleted, or its photo is wanted back
  await changeCutout(id, drawn);
  return 'made';
}

const ready = () => canCutOut() && navigator.onLine && accountState().user != null;
let running = false;
/** Draws what is still to be drawn, one after the other, if the user wants that. Goes on the next time the app opens. */
export async function drawShopPictures(): Promise<void> {
  if (running || !shopOn() || !ready()) return;
  running = true;
  const release = holdReload();
  let stopped: Drawing['stopped'] = null;
  try {
    while (shopOn() && ready()) {
      const [items, cuts] = [await allItems(), await allCutouts()];
      const has = (id: string) => cuts.has(cutoutId(id));
      const known = marks();
      const item = nextToDraw(items, has, known);
      tell({ left: items.filter((i) => has(i.imageId) && !known[i.imageId]).length, stopped: null });
      if (!item) {
        writeJsonValue(MARKS_KEY, Object.fromEntries(Object.entries(known).filter(([id]) => items.some((i) => i.imageId === id)))); // not of pieces that are gone
        break;
      }
      const outcome = await draw(item);
      if (outcome === 'today') {
        stopped = 'today';
        break;
      }
      if (outcome !== 'gone') setMark(item.imageId, outcome);
    }
  } catch {
    stopped = 'failed';
  } finally {
    running = false;
    release();
    tell({ left: 0, stopped });
  }
}

export function setShopOn(on: boolean) {
  setFlag(ON_KEY, on);
  tell({ stopped: null });
  void drawShopPictures();
}

/** Draws one piece because the user asks for it, whatever was decided about it before. */
export async function drawOne(item: ClothingItem): Promise<Outcome> {
  const outcome = await draw(item);
  if (outcome === 'made' || outcome === 'refused') setMark(item.imageId, outcome);
  return outcome;
}
/** Back to the user's own photo, without its background. */
export async function backToPhoto(item: ClothingItem): Promise<void> {
  const photo = await getImage(item.imageId);
  const cut = photo ? await cutOut(photo, true) : null;
  setMark(item.imageId, 'own'); // first, so that it is not drawn again
  await changeCutout(item.imageId, cut);
}
