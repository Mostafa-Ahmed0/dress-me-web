// Inside the Android app (android/): files and texts go to the phone in pieces, because a page there cannot save or share.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appVersion, inApp, saveFile, shareFile, shareText } from '../src/ui/phone';

function phone(ok = true) {
  const got = { name: '', type: '', data: '', end: '', text: '' };
  vi.stubGlobal('WardrobeApp', {
    begin: (name: string, type: string) => Object.assign(got, { name, type, data: '' }),
    add: (part: string) => { got.data += Buffer.from(part, 'base64').toString('latin1'); },
    save: () => { got.end = 'save'; return ok; },
    share: () => { got.end = 'share'; return ok; },
    shareText: (t: string) => { got.text = t; },
  });
  return got;
}
afterEach(() => vi.unstubAllGlobals());

describe('the Android app', () => {
  it('is not there in a browser', () => expect(inApp()).toBe(false));
  it('says which version it is, which the first ones could not', () => {
    expect(appVersion()).toBeNull();
    phone();
    expect(appVersion()).toBe('1.2 or older');
    vi.stubGlobal('WardrobeApp', { version: () => '1.3' });
    expect(appVersion()).toBe('1.3');
  });
  it('gets a big file whole, in pieces', async () => {
    const got = phone();
    const bytes = new Uint8Array(2_000_003).map((_, i) => (i * 31) % 256);
    await saveFile(new File([bytes], 'a.json', { type: 'application/json' }));
    expect(got).toMatchObject({ name: 'a.json', type: 'application/json', end: 'save' });
    expect(Buffer.from(got.data, 'latin1').equals(Buffer.from(bytes))).toBe(true);
  });
  it('says when a file could not be saved, so a backup is not taken for safe', async () => {
    phone(false);
    await expect(saveFile(new File(['x'], 'a.json'))).rejects.toThrow();
  });
  it('shares a picture and a text', async () => {
    const got = phone();
    await shareFile(new File(['x'], 'outfit.jpg', { type: 'image/jpeg' }));
    expect(got).toMatchObject({ data: 'x', end: 'share' });
    shareText('Packing');
    expect(got.text).toBe('Packing');
  });
});
