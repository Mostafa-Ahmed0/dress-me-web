// A tie or a belt is so narrow that most of its photo is floor, which was then taken for its colour.
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';

const [FLOOR, NAVY, RED] = [0xffe1dcd7, 0xff28376a, 0xffb02030];
const c = (...argbs: number[]) => argbs.map((argb) => ({ argb, proportion: 1 / argbs.length }));
vi.mock('../src/image/photo', () => ({ photoPixels: async (b: Blob) => ({ pixels: await b.text(), width: 1, height: 1 }) }));
vi.mock('../src/worker/client', () => ({ engine: { extractColors: async (text: string) => c(...text.split(',').map(Number)) } }));
const seen = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, guess: async () => seen.answer }));

import { addItem, clearAll, cutoutId, getImage, getItem, setCutout } from '../src/data/db';
import { newItem } from '../src/engine/model';
import { truer, under } from '../src/image/truer';
import { rightColours, rightOlder } from '../src/ui/colours';
import { lookAt } from '../src/ui/looks';

it('the colours of the piece count where those of the photo are of something else', () => {
  expect(truer(c(FLOOR, NAVY), c(NAVY))).toEqual(c(NAVY));
});
it('those of the photo stay where the piece has them too, or nothing was found', () => {
  expect(truer(c(NAVY, RED), c(0xff26356a))).toBeNull();
  expect(truer(c(NAVY), c(RED, NAVY))).toBeNull();
  expect(truer(c(FLOOR), [])).toBeNull();
  expect(truer([], c(NAVY))).toEqual(c(NAVY));
});
it('are read under the mask alone', () => {
  const edge = 64, rgba = new Uint8ClampedArray(edge * edge * 4), alpha = new Uint8ClampedArray(edge * edge);
  for (let i = 0; i < edge * edge; i++) {
    const on = Math.abs((i % edge) - 32) < 4;
    alpha[i] = on ? 255 : 0;
    rgba.set(on ? [0x28, 0x37, 0x6a, 255] : [0xe1, 0xdc, 0xd7, 255], i * 4);
  }
  const found = under(rgba, alpha, edge);
  expect(found).toHaveLength(1);
  expect(truer(c(NAVY), found)).toBeNull();
});

const photoOf = (...argbs: number[]) => new Blob([argbs.join()]);
const save = async (...argbs: number[]) => (await getItem(await addItem(newItem({ category: 'BELT', colors: c(...argbs) }), photoOf(FLOOR, NAVY))))!;
beforeEach(clearAll);
it('a saved piece gets them once its background is gone', async () => {
  const tie = await save(FLOOR, NAVY);
  await rightColours(tie.imageId, photoOf(FLOOR, NAVY), photoOf(NAVY));
  expect((await getItem(tie.id))!.colors).toEqual(c(NAVY));
});
it('unless the user chose other ones, or they were right', async () => {
  const chosen = await save(RED);
  await rightColours(chosen.imageId, photoOf(FLOOR, NAVY), photoOf(NAVY));
  expect((await getItem(chosen.id))!.colors).toEqual(c(RED));
  const right = await save(NAVY, RED);
  await rightColours(right.imageId, photoOf(NAVY, RED), photoOf(NAVY));
  expect((await getItem(right.id))!.colors).toEqual(c(NAVY, RED));
});
it('pieces from before this was known get them too, once, and the app says so', async () => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
  const [tie, chosen, open] = [await save(FLOOR, NAVY), await save(RED), await save(FLOOR, NAVY)];
  for (const i of [tie, chosen]) await setCutout(i.imageId, photoOf(NAVY));
  expect(await rightOlder()).toBe(1);
  const main = async (i: { id: number }) => (await getItem(i.id))!.colors[0].argb;
  expect([await main(tie), await main(chosen), await main(open)]).toEqual([NAVY, RED, FLOOR]);
  expect(await getImage(cutoutId(open.imageId))).toBeFalsy();
  const later = await save(FLOOR, NAVY);
  await setCutout(later.imageId, photoOf(NAVY));
  expect(await rightOlder()).toBe(0);
});
it('looking at a photo tells them right away, but not for several pieces on one', async () => {
  const told = vi.fn();
  seen.answer = { is: 'hat', chance: 0.3, pieces: 1, colours: c(NAVY) };
  await lookAt(new Blob(), c(FLOOR), told);
  expect(told).toHaveBeenCalledExactlyOnceWith(c(NAVY));
  seen.answer = { is: 'hat', chance: 0.3, pieces: 2, colours: c(NAVY) };
  await lookAt(new Blob(), c(FLOOR), told);
  await lookAt(new Blob(), c(NAVY), told);
  expect(told).toHaveBeenCalledOnce();
});
