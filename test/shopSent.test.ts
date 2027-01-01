// What leaves the device for a shop-style picture.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';
import * as D from '../src/data/db';

const cutter = vi.hoisted(() => ({ cut: null as Blob | null, asked: [] as boolean[] }));
vi.mock('../src/image/cutoutClient', () => ({ canCutOut: () => true, cutOut: async (_: Blob, anyway = false) => (cutter.asked.push(anyway), cutter.cut) }));

const text = (b: Blob) => b.text();
describe('what is sent for a shop-style picture', () => {
  beforeEach(async () => {
    await D.clearAll();
    cutter.asked = [];
  });
  const add = async () => (await D.getItem(await D.addItem(newItem({ category: 'SWEATER' }), new Blob(['photo'], { type: 'image/jpeg' }))))!;

  it('is the piece alone if it can be cut out cleanly', async () => {
    const { whatIsSent } = await import('../src/ui/shop');
    cutter.cut = new Blob(['cut']);
    const sent = (await whatIsSent(await add()))!;
    expect([await text(sent.picture), sent.whole]).toEqual(['cut', false]);
  });

  it('is the photo if not, and says so: never a garment with its sleeves cut off', async () => {
    const { whatIsSent } = await import('../src/ui/shop');
    cutter.cut = null;
    const sent = (await whatIsSent(await add()))!;
    expect([await text(sent.picture), sent.whole]).toEqual(['photo', true]);
    expect(cutter.asked).toEqual([false]); // no guessing
  });
});

describe('a piece that cannot be cut out', () => {
  it('waits for a yes to its whole photo, and stops waiting once there is an answer', async () => {
    const mem = new Map([['wm.shopPictures', '1']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
    const { askAbout, toAsk, stopAsking } = await import('../src/ui/shop');
    const items = [{ ...newItem({ category: 'SWEATER' }), imageId: 'a' }, { ...newItem({ category: 'SWEATER' }), imageId: 'b' }];
    askAbout('a');
    askAbout('a');
    askAbout('gone');
    expect(toAsk(items).map((i) => i.imageId)).toEqual(['a']);
    stopAsking(['a']);
    expect(toAsk(items)).toEqual([]);
  });
});
