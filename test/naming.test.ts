// Naming-only colours (engine/color.ts NAMING_ONLY); the same cases run on Android in ColorNamingTest.kt.
import { describe, expect, it } from 'vitest';
import { nameOf, personalPalette } from '../src/engine/analyzer';
import { emptyProfile, itemColor, newItem } from '../src/engine/model';
import { Draft } from '../src/ui/draft';
import { kindLabel, plainReasons, titleOf } from '../src/ui/format';

const c = (rgb: number) => (0xff000000 | rgb) >>> 0;

describe('naming-only colours', () => {
  it('name muted tones from real photos', () => {
    expect(nameOf(c(0x4a3933))).toBe('dark brown'); // brown leather boots on white
    expect(nameOf(c(0x768499))).toBe('grey blue'); // light-blue tee in shade
    expect(nameOf(c(0x957743))).toBe('dark khaki'); // sand cargo trousers
    expect(nameOf(c(0x464a45))).toBe('dark grey'); // a grey-green shirt, which is anything but brown
    expect(nameOf(c(0x4c4c4c))).toBe('dark grey');
    expect(nameOf(c(0x413732))).toBe('dark brown'); // wool trousers
  });
  it('leave table colours unchanged', () => {
    expect(nameOf(c(0x3a3b3d))).toBe('charcoal');
    expect(nameOf(c(0x6f4a2f))).toBe('brown');
    expect(nameOf(c(0x8e8e8e))).toBe('grey');
    expect(nameOf(c(0x8a8450))).toBe('khaki green');
  });
  it('are never palette colours', () => {
    const names = new Set<string>();
    for (const skin of [0xfff1d9c8, 0xffd7a982, 0xffa1694a, 0xff5c3a28]) {
      for (const undertone of ['WARM', 'COOL', 'NEUTRAL'] as const)
        personalPalette({ ...emptyProfile(), skinTone: skin, undertone }).forEach((p) => names.add(p.name));
    }
    personalPalette(emptyProfile()).forEach((p) => names.add(p.name));
    for (const n of ['dark brown', 'grey blue', 'dark khaki']) expect(names.has(n)).toBe(false);
  });
});

describe('the title of a piece', () => {
  it('is its name, or its colour and kind in everyday words', () => {
    expect(titleOf(newItem({ category: 'SWEATER', colors: [{ argb: 0xff1b2a4a, proportion: 1 }] }))).toBe('Navy jumper');
    expect(titleOf(newItem({ category: 'SHIRT', name: ' ' }))).toBe('Shirt');
    expect(titleOf(newItem({ category: 'SHIRT', name: "Dad's" }))).toBe("Dad's");
  });
});

describe('words on small labels and cards', () => {
  it('calls a kind by its everyday name, which fits below a small photo', () => {
    expect(kindLabel('SHIRT')).toBe('Shirt');
    expect(kindLabel('HOODIE')).toBe('Hoodie');
    expect(kindLabel('T_SHIRT')).toBe('T-shirt');
  });

  it('does not say twice which colours an outfit has', () => {
    const neutral = { text: 'An all-neutral palette of navy, stone and black is easy to wear', impact: 'POSITIVE' as const };
    const simple = { text: 'Keeps to a simple palette of stone, navy and black', impact: 'NEUTRAL' as const };
    const casual = { text: 'Everything is casual', impact: 'NEUTRAL' as const };
    expect(plainReasons([neutral, simple, casual])).toEqual([neutral, casual]);
    expect(plainReasons([simple, casual])).toEqual([simple, casual]);
    // What is missing is said above the reasons already.
    expect(plainReasons([{ text: 'Needs shoes to be wearable', impact: 'NEGATIVE' }, casual])).toEqual([casual]);
  });
});

describe('an item that is being edited', () => {
  const item = newItem({ id: 3, category: 'JEANS', colors: [{ argb: c(0x33435f), proportion: 0.7 }, { argb: c(0x141414), proportion: 0.3 }], seasons: ['WINTER'] });
  it('has changes only if something would be saved differently', () => {
    const draft = Draft.from(item);
    expect(Draft.changes(draft, item)).toBe(false);
    expect(Draft.changes({ ...draft, name: ' ' }, item)).toBe(false);
    expect(Draft.changes({ ...draft, name: 'Old ones' }, item)).toBe(true);
    expect(Draft.changes(Draft.removeColor(draft, 1), item)).toBe(true);
    expect(Draft.changes({ ...draft, seasons: [] }, item)).toBe(true);
  });
});

describe('a piece that changes while it is being edited', () => {
  const opened = newItem({ id: 1, category: 'BELT', colors: [itemColor(c(0xaa8866), 1)], warmth: 1 });
  // The background was removed meanwhile, which corrected the colours; another device made it warmer.
  const now = { ...opened, colors: [itemColor(c(0x112244), 1)], warmth: 3, away: true };
  it('gets only what was changed in the form', () => {
    const saved = Draft.applyTo(Draft.onto({ ...Draft.from(opened), name: 'Silk belt' }, opened, now), now);
    expect(saved).toEqual({ ...now, name: 'Silk belt' });
  });
  it('keeps what was chosen in the form', () => {
    const saved = Draft.applyTo(Draft.onto({ ...Draft.withCategory(Draft.from(opened), 'SCARF'), warmth: 5 }, opened, now), now);
    expect([saved.category, saved.warmth, saved.colors]).toEqual(['SCARF', 5, now.colors]);
  });
  it('asks about nothing if the form was left as it was', () => {
    expect(Draft.changes(Draft.onto(Draft.from(opened), opened, now), now)).toBe(false);
  });
});
