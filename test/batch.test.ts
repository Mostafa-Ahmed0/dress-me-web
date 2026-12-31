// Many photos at once (src/ui/batch.ts) on the real storage layer (fake-indexeddb).
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
// Decoding needs a browser; which photo opens is all that matters here.
vi.mock('../src/image/photo', () => ({
  importPhoto: async (f: File) => {
    if (f.name === 'broken') throw new Error('Not an image');
    return { jpeg: new Blob([f.name], { type: 'image/jpeg' }), width: 1, height: 1, analysis: { pixels: new Uint32Array(1), width: 1, height: 1 } };
  },
}));
vi.mock('../src/worker/client', () => ({ engine: { extractColors: async () => [{ argb: 0xff1b2a4a, proportion: 1 }] } }));

import { addItem, allItems, clearAll, db, getImage } from '../src/data/db';
import { exportBackup, importBackup } from '../src/data/backup';
import { newItem } from '../src/engine/model';
import { addPhotos, changeDraft, missedText, pieces, removePieces, savePieces, setKind, tidy } from '../src/ui/batch';
import { photoUrl, prunePhotoUrls } from '../src/ui/store';

const files = (...names: string[]) => names.map((n) => new File(['x'], n));
const text = async (id: string) => (await getImage(id))?.text();
beforeEach(async () => {
  await clearAll();
  await tidy();
});

describe('many photos at once', () => {
  it('waits with every photo and its colours, and counts what would not open', async () => {
    expect(await addPhotos(files('a', 'broken', 'b'))).toEqual({ unopened: 1, noRoom: 0, known: 0 });
    expect(await Promise.all(pieces().map((p) => text(p.id)))).toEqual(['a', 'b']);
    expect(pieces()[0].draft).toMatchObject({ category: null, colors: [{ argb: 0xff1b2a4a }] });
    expect(await allItems()).toEqual([]);
  });

  it('photos chosen while others are still arriving join them', async () => {
    await Promise.all([addPhotos(files('a', 'b')), addPhotos(files('c'))]);
    expect(await Promise.all(pieces().map((p) => text(p.id)))).toEqual(['a', 'b', 'c']);
  });

  it('leaves out a photo that is there already: chosen twice, still waiting, or in the wardrobe', async () => {
    expect(await addPhotos(files('a', 'a', 'b'))).toMatchObject({ known: 1 });
    setKind([pieces()[0].id], 'JEANS');
    await savePieces();
    expect(await addPhotos(files('a', 'b', 'c'))).toEqual({ unopened: 0, noRoom: 0, known: 2 });
    expect(await Promise.all(pieces().map((p) => text(p.id)))).toEqual(['b', 'c']);
  });

  it('says what did not make it', () => {
    expect(missedText({ unopened: 0, noRoom: 0, known: 0 })).toBe('');
    expect(missedText({ unopened: 1, noRoom: 0, known: 0 })).toBe("1 photo couldn't be opened.");
    expect(missedText({ unopened: 0, noRoom: 0, known: 1 })).toBe('1 photo was left out: you added it before.');
    expect(missedText({ unopened: 2, noRoom: 3, known: 4 })).toBe("4 photos were left out: you added them before. 2 photos couldn't be opened. 3 photos couldn't be stored: this device is full.");
  });

  it('gives several the same kind, and saves only what has one', async () => {
    await addPhotos(files('a', 'b', 'c'));
    const [a, b, c] = pieces().map((p) => p.id);
    setKind([a, c], 'COAT');
    changeDraft(c, (d) => ({ ...d, name: 'Long coat' }));
    const saved = await savePieces();
    expect(saved.map((i) => [i.imageId, i.category, i.name, i.warmth])).toEqual([[a, 'COAT', null, 5], [c, 'COAT', 'Long coat', 5]]);
    expect((await allItems()).map((i) => i.imageId).sort()).toEqual([a, c].sort());
    expect(pieces().map((p) => p.id)).toEqual([b]);
    expect(await text(a)).toBe('a');
    const owed = await (await db()).getAll('pending');
    expect(owed.map((p) => [p.table, p.photo])).toEqual([['items', true], ['items', true]]);
  });

  it('saving twice at the same time adds nothing twice', async () => {
    await addPhotos(files('a', 'b'));
    setKind(pieces().map((p) => p.id), 'JEANS');
    await Promise.all([savePieces(), savePieces()]);
    expect(await allItems()).toHaveLength(2);
  });

  it('removing one takes its photo along', async () => {
    await addPhotos(files('a', 'b'));
    const [a, b] = pieces().map((p) => p.id);
    await removePieces([a]);
    expect(pieces().map((p) => p.id)).toEqual([b]);
    expect(await getImage(a)).toBeUndefined();
  });

  it('forgets what is already in the wardrobe or has no photo any more', async () => {
    await addPhotos(files('a', 'b', 'c'));
    const [a, b, c] = pieces().map((p) => p.id);
    await addItem(newItem({ category: 'JEANS', imageId: a }), new Blob(['a'])); // closed right after saving
    await (await db()).delete('images', b);
    await tidy();
    expect(pieces().map((p) => p.id)).toEqual([c]);
  });

  it('keeps the pictures on screen when the wardrobe changes', async () => {
    await addPhotos(files('a'));
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const url = photoUrl(pieces()[0].id);
    await url;
    prunePhotoUrls(new Set());
    expect(photoUrl(pieces()[0].id)).toBe(url);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('importing a backup leaves the waiting photos alone, emptying the device does not', async () => {
    await addPhotos(files('a'));
    const [{ id }] = pieces();
    await importBackup(await exportBackup());
    expect(await text(id)).toBe('a');
    await clearAll();
    expect(pieces()).toEqual([]);
    expect(await getImage(id)).toBeUndefined();
  });
});
