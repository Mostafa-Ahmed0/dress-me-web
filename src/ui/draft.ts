import { CATEGORY, SPECIAL, categoryOf, isSpecial, itemColor, kindOf, newItem, specialOf, usualFormality, type Category, type ClothingItem, type Formality, type ItemColor, type Kind, type Pattern, type Season, type Special } from '../engine/model';

// Port of ui/wardrobe/ItemDraft.kt
export interface DraftColor {
  argb: number;
  proportion: number;
}
export type Field = 'WARMTH' | 'FORMALITY' | 'WATER' | 'COLORS';
export interface ItemDraft {
  category: Category | null;
  kind?: Special | '';
  colors: DraftColor[];
  warmth: number;
  formality: Formality;
  pattern: Pattern;
  waterResistant: boolean;
  name: string;
  seasons: Season[];
  touched: Field[];
}
export const MAX_COLORS = 5;
export const MAX_NAME = 60;
export const emptyDraft = (): ItemDraft => ({
  category: null, colors: [], warmth: 2, formality: 'CASUAL', pattern: 'SOLID', waterResistant: false, name: '', seasons: [], touched: [],
});
export const touch = (d: ItemDraft, f: Field) => (d.touched.includes(f) ? d.touched : [...d.touched, f]);
export const Draft = {
  kind: (d: ItemDraft): Kind | null => d.category && kindOf({ category: d.category, kind: d.kind }),
  withCategory: (d: ItemDraft, k: Kind): ItemDraft => {
    const [c, special] = [categoryOf(k), isSpecial(k) ? SPECIAL[k] : null];
    return {
      ...d,
      category: c,
      kind: special?.id ?? '',
      warmth: d.touched.includes('WARMTH') ? d.warmth : special?.warmth ?? CATEGORY[c].defaultWarmth,
      formality: d.touched.includes('FORMALITY') ? d.formality : special?.formality ?? usualFormality(c),
      waterResistant: d.touched.includes('WATER') ? d.waterResistant : CATEGORY[c].defaultWaterResistant,
    };
  },
  withExtracted: (d: ItemDraft, cs: ItemColor[]): ItemDraft => (d.touched.includes('COLORS') ? d : { ...d, colors: cs.map((c) => ({ argb: c.argb, proportion: c.proportion })) }),
  removeColor: (d: ItemDraft, i: number): ItemDraft => ({ ...d, colors: d.colors.filter((_, k) => k !== i), touched: touch(d, 'COLORS') }),
  makeDominant: (d: ItemDraft, i: number): ItemDraft =>
    i <= 0 || i >= d.colors.length ? d : { ...d, colors: [d.colors[i], ...d.colors.filter((_, k) => k !== i)], touched: touch(d, 'COLORS') },
  addColor: (d: ItemDraft, argb: number): ItemDraft => {
    if (d.colors.some((c) => c.argb === argb)) return d;
    const min = d.colors.length ? Math.min(...d.colors.map((c) => c.proportion)) / 2 : 1;
    const p = Math.min(1, Math.max(0.05, min));
    return { ...d, colors: [...d.colors, { argb, proportion: Math.fround(p) }].slice(0, MAX_COLORS), touched: touch(d, 'COLORS') };
  },
  normalizedColors: (d: ItemDraft): ItemColor[] => {
    const props = d.colors.map((c) => c.proportion).sort((a, b) => b - a);
    return d.colors.map((c, i) => itemColor(c.argb, props[i]));
  },
  /** A new item. Only for a draft that has a category. */
  toItem: (d: ItemDraft): ClothingItem => ({
    ...newItem({
      category: d.category!, name: d.name.trim() || null, colors: Draft.normalizedColors(d), warmth: d.warmth, formality: d.formality, pattern: d.pattern,
      waterResistant: d.waterResistant, seasons: d.seasons, createdAt: Date.now(),
    }),
    ...(d.kind ? { kind: d.kind } : {}),
  }),
  from: (i: ClothingItem): ItemDraft => ({
    category: i.category, kind: specialOf(i), colors: i.colors.map((c) => ({ ...c })), warmth: i.warmth, formality: i.formality, pattern: i.pattern,
    waterResistant: i.waterResistant, name: i.name ?? '', seasons: [...i.seasons], touched: ['WARMTH', 'FORMALITY', 'WATER', 'COLORS'],
  }),
  /** For the same piece in another colour: all but the colours and the name. */
  like: (i: ClothingItem): ItemDraft => ({ ...Draft.from(i), colors: [], name: '', touched: ['WARMTH', 'FORMALITY', 'WATER'] }),
  applyTo: (d: ItemDraft, i: ClothingItem): ClothingItem => ({
    ...i,
    name: d.name.trim() || null,
    category: d.category ?? i.category,
    ...(d.kind || i.kind ? { kind: d.kind ?? '' } : {}),
    colors: Draft.normalizedColors(d),
    warmth: d.warmth,
    formality: d.formality,
    pattern: d.pattern,
    waterResistant: d.waterResistant,
    seasons: d.seasons,
  }),
  /** What was changed in the form since it was [opened], onto the piece as it is [now]: meanwhile its colours may have been
   *  corrected as the background went, or another device may have changed it. */
  onto: (d: ItemDraft, opened: ClothingItem, now: ClothingItem): ItemDraft => {
    const [a, b] = [Draft.from(opened), Draft.from(now)];
    const same = (...keys: (keyof ItemDraft)[]) => keys.every((k) => JSON.stringify(d[k]) === JSON.stringify(a[k]));
    const left = (...keys: (keyof ItemDraft)[]) => (same(...keys) ? Object.fromEntries(keys.map((k) => [k, b[k]])) : {});
    return { ...d, ...left('category', 'kind'), ...left('colors'), ...left('warmth'), ...left('formality'), ...left('pattern'), ...left('waterResistant'), ...left('name'), ...left('seasons') };
  },
  /** Whether saving would change anything about [i]. */
  changes: (d: ItemDraft, i: ClothingItem): boolean => JSON.stringify(Draft.applyTo(d, i)) !== JSON.stringify(Draft.applyTo(Draft.from(i), i)),
};
