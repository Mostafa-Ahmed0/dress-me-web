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
