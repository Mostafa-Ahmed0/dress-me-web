import { afterEach, describe, expect, it, vi } from 'vitest';
import { itemColor, type ClothingItem } from '../src/engine/model';
import { wardrobe } from './fixtures';
import { directionOf, roomColour, showScreen } from '../src/ui/motion';

const wearing = (...argb: number[]): ClothingItem[] => argb.map((c, i) => ({ ...wardrobe[i], colors: [itemColor(c, 0.9), itemColor(0xffff0000, 0.1)] }));

describe('movement between screens', () => {
  it('knows tabs, going deeper and coming back', () => {
    expect(directionOf('today', 'plan', false)).toBe('tab');
    expect(directionOf('wardrobe', 'item/3', false)).toBe('forward');
    expect(directionOf('item/3', 'match/3', false)).toBe('forward');
    expect(directionOf('match/3', 'item/3', true)).toBe('back');
    expect(directionOf('add', 'wardrobe', false)).toBe('back');
  });
});

describe('showing the next screen', () => {
  afterEach(() => vi.unstubAllGlobals());
  const browser = (vendor: string, still = false) => {
    const main = { animate: vi.fn() };
    const doc = { visibilityState: 'visible', documentElement: { dataset: {} as Record<string, string> }, querySelector: () => main, querySelectorAll: () => [],
      startViewTransition: vi.fn((f: () => void) => { f(); const p = Promise.resolve(); return { ready: p, finished: p, updateCallbackDone: p, skipTransition() {} }; }) };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { vendor, userActivation: { hasBeenActive: true } });
    vi.stubGlobal('matchMedia', () => ({ matches: still }));
    return { doc, main };
  };
  it('goes by view transitions in Chrome', () => {
    const { doc, main } = browser('Google Inc.'), update = vi.fn();
    showScreen('today', 'plan', false, update);
    expect(update).toHaveBeenCalledOnce();
    expect(doc.startViewTransition).toHaveBeenCalledOnce();
    expect(main.animate).not.toHaveBeenCalled();
  });
  it('does without them on iPhones, where each keeps over 100 MB for good: the content moves in by itself', () => {
    const { doc, main } = browser('Apple Computer, Inc.'), update = vi.fn();
    showScreen('wardrobe', 'plan', false, update);
    expect(update).toHaveBeenCalledOnce();
    expect(doc.startViewTransition).not.toHaveBeenCalled();
    expect(main.animate).toHaveBeenCalledOnce();
  });
  it('only switches where less movement is asked for', () => {
    const { main } = browser('Apple Computer, Inc.', true), update = vi.fn();
    showScreen('wardrobe', 'plan', false, update);
    expect(update).toHaveBeenCalledOnce();
    expect(main.animate).not.toHaveBeenCalled();
  });
});

describe('the colour of the room', () => {
  it('is the liveliest main colour of the outfit, and none without colours', () => {
    expect(roomColour(wearing(0xffffffff, 0xff6d1f2e, 0xff111111))).toBe(0xff6d1f2e);
    expect(roomColour([{ ...wardrobe[0], colors: [] }])).toBeNull();
    expect(roomColour([])).toBeNull();
  });
});
