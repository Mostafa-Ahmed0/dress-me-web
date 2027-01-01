// Winter and summer clothes do not go together, whatever the score says.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { clash, outOfPlace } from '../src/engine/clash';
import { makeOutfit, newItem, type Category, type Outfit, type Special, type WeatherSnapshot } from '../src/engine/model';
import { choose } from '../src/engine/trip';
import type { AppData } from '../src/ui/store';
import { tasteRound } from '../src/ui/taste';
import { chooseWeek } from '../src/ui/week';
import { localDay } from '../src/ui/wear';

let id = 0;
const piece = (category: Category) => newItem({ id: ++id, category });
const of = (total: number, ...kinds: Category[]): Outfit => {
  const o = makeOutfit(kinds.map(piece));
  return { ...o, score: { ...o.score, total } };
};
const kinds = (o: Outfit | null | undefined) => o?.items.map((i) => i.category);

describe('winter and summer clothes together', () => {
  it('clash', () => {
    expect(clash([piece('PUFFER'), piece('T_SHIRT'), piece('SHORTS'), piece('SNEAKERS')])).toBeGreaterThan(8);
    expect(clash([piece('COAT'), piece('JEANS'), piece('SANDALS')])).toBeGreaterThan(8);
    expect(clash([piece('T_SHIRT'), piece('SHORTS'), piece('GLOVES')])).toBeGreaterThan(8);
  });
  it('are only those: a jumper, a light jacket or boots with shorts are fine', () => {
    expect(clash([piece('SWEATER'), piece('SHORTS'), piece('BOOTS')])).toBe(0);
    expect(clash([piece('LIGHT_JACKET'), piece('SHORTS')])).toBe(0);
    expect(clash([piece('PUFFER'), piece('JEANS'), piece('BOOTS')])).toBe(0);
  });
  it('go by how warm the user said a coat is', () => {
    expect(clash([{ ...piece('COAT'), warmth: 2 }, piece('SHORTS')])).toBe(0);
  });
});

describe('the more exact kinds', () => {
  const one = (category: Category, kind: Special) => ({ ...piece(category), kind });
  const joggers = one('TROUSERS', 'JOGGERS'), waistcoat = one('CARDIGAN', 'WAISTCOAT'), cropped = one('TROUSERS', 'CROPPED_TROUSERS');
  const tie = one('BELT', 'TIE'), dungarees = one('JEANS', 'DUNGAREES');
  it('a tie asks for a shirt, and not for shorts, joggers, dungarees or a hoodie', () => {
    expect(clash([tie, piece('SHIRT'), piece('TROUSERS'), piece('BLAZER')])).toBe(0);
    expect(clash([tie, piece('SHIRT'), piece('SWEATER'), piece('CHINOS')])).toBe(0);
    expect(clash([tie, piece('T_SHIRT'), piece('TROUSERS')])).toBeGreaterThan(8);
    for (const c of ['SHORTS', 'HOODIE'] as const) expect(clash([tie, piece('SHIRT'), piece(c)]), c).toBeGreaterThan(8);
    expect(clash([tie, piece('SHIRT'), dungarees])).toBeGreaterThan(8);
  });
  it('dungarees go with a T-shirt, a shirt or a jumper, not with a blazer, a waistcoat or dress shoes', () => {
    for (const c of ['T_SHIRT', 'SHIRT', 'SWEATER', 'SNEAKERS'] as const) expect(clash([dungarees, piece(c)]), c).toBe(0);
    for (const c of ['BLAZER', 'DRESS_SHOES'] as const) expect(clash([dungarees, piece(c)]), c).toBeGreaterThan(8);
    expect(clash([dungarees, piece('SHIRT'), waistcoat])).toBeGreaterThan(8);
  });
  it('joggers do not go with a shirt, a blazer or dress shoes, but with a T-shirt or a hoodie', () => {
    for (const c of ['SHIRT', 'BLOUSE', 'BLAZER', 'DRESS_SHOES', 'HEELS'] as const) expect(clash([joggers, piece(c)]), c).toBeGreaterThan(8);
    expect(clash([joggers, piece('T_SHIRT'), piece('HOODIE'), piece('SNEAKERS')])).toBe(0);
    expect(clash([piece('TROUSERS'), piece('SHIRT'), piece('DRESS_SHOES')])).toBe(0);
  });
  it('a waistcoat wants a shirt under it', () => {
    expect(clash([waistcoat, piece('POLO'), piece('CHINOS')])).toBeGreaterThan(8);
    expect(clash([waistcoat, piece('SHIRT'), piece('CHINOS')])).toBe(0);
    expect(clash([waistcoat, piece('BLOUSE'), piece('SKIRT')])).toBe(0);
  });
  it('cropped trousers are for mild days', () => {
    expect(clash([cropped, piece('SHIRT')], at(18))).toBe(0);
    expect(clash([cropped, piece('SHIRT')], at(8))).toBeGreaterThan(8);
    expect(clash([cropped, piece('SHIRT')])).toBe(0);
  });
});

const at = (t: number): WeatherSnapshot => ({
  temperatureC: t, feelsLikeC: t, precipitationProbability: 0, isRaining: false, windKph: 5, condition: 'CLOUDY', locationName: null, fetchedAt: 0, isManualOverride: true, dailyMinC: null, dailyMaxC: null,
});

describe('bare legs and feet when it is cool', () => {
  const shorts = of(92, 'T_SHIRT', 'SHORTS', 'SNEAKERS'), jeans = of(84, 'T_SHIRT', 'JEANS', 'SNEAKERS');
  it('cost more the cooler it is, and nothing from 20 degrees on or without weather', () => {
    const cost = [12, 16, 18, 20, 27].map((t) => clash(shorts.items, at(t)));
    expect(cost[0]).toBe(cost[1]);
    expect(cost[1]).toBeGreaterThan(cost[2]);
    expect(cost[2]).toBeGreaterThan(0);
    expect(cost.slice(3)).toEqual([0, 0]);
    expect(clash(shorts.items)).toBe(0);
    expect(clash(jeans.items, at(12))).toBe(0);
  });
  it('are not planned for a cool day of the week or a trip if there is something else', () => {
    const day = (t: number) => ({ date: '2027-04-01', occasion: null, candidates: [shorts, jeans], fixed: null, skipped: [], weather: at(t) });
    const own = { items: [], ratings: [], wears: [] };
    expect([16, 24].map((t) => kinds(chooseWeek([day(t)], own)[0])![1])).toEqual(['JEANS', 'SHORTS']);
    expect([16, 24].map((t) => kinds(choose([[shorts, jeans]], undefined, (o) => clash(o.items, at(t)))[0])![1])).toEqual(['JEANS', 'SHORTS']);
  });
  it('nor is a down jacket over shorts in the week', () => {
    const odd = of(82, 'PUFFER', 'T_SHIRT', 'SHORTS'), good = of(76, 'PUFFER', 'T_SHIRT', 'JEANS');
    expect(chooseWeek([{ date: '2027-04-01', occasion: null, candidates: [odd, good], fixed: null, skipped: [] }], { items: [], ratings: [], wears: [] })).toEqual([good]);
  });
});

describe('an occasion', () => {
  it('has no place for what is two steps too casual or too dressy', () => {
    const suit = of(90, 'SHIRT', 'TROUSERS', 'DRESS_SHOES').items, sporty = of(81, 'T_SHIRT', 'JEANS', 'SNEAKERS').items;
    const dressy = suit.filter((i) => i.formality === 'FORMAL').length, casual = sporty.filter((i) => i.formality === 'CASUAL').length;
    expect([dressy > 0, casual > 1]).toEqual([true, true]);
    expect(outOfPlace(suit, 'FORMAL')).toBe(0);
    expect(outOfPlace(sporty, 'FORMAL')).toBeGreaterThan(15);
    expect(outOfPlace(suit, 'CASUAL')).toBeGreaterThan(0);
    expect([outOfPlace(sporty, 'SMART_CASUAL'), outOfPlace(sporty, null)]).toEqual([0, 0]);
  });
  it('does not mind a casual scarf', () => {
    expect(outOfPlace([{ ...piece('SCARF'), formality: 'CASUAL' }], 'FORMAL')).toBe(0);
  });
  it('comes before variety in the week and on a trip', () => {
    const suit = of(90, 'SHIRT', 'TROUSERS', 'DRESS_SHOES'), sporty = of(84, 'T_SHIRT', 'JEANS', 'SNEAKERS');
    const days = ['2027-04-01', '2027-04-02'].map((date) => ({ date, occasion: 'FORMAL' as const, candidates: [suit, sporty], fixed: null, skipped: [] }));
    expect(chooseWeek(days, { items: [], ratings: [], wears: [] })).toEqual([suit, suit]);
  });
});

describe('suggestions', () => {
  let rank: typeof import('../src/ui/rank').rank, poolSize: typeof import('../src/ui/rank').poolSize;
  beforeAll(async () => {
    vi.stubGlobal('indexedDB', undefined);
    ({ rank, poolSize } = await import('../src/ui/rank'));
  });
  const odd = of(82, 'PUFFER', 'T_SHIRT', 'SHORTS'), good = of(76, 'PUFFER', 'T_SHIRT', 'JEANS');
  const clothes = [...odd.items, ...good.items];
  const data = { items: clothes, owned: clothes, ratings: [], wears: [] } as unknown as AppData;
  it('put the outfit without a clash first, scores unchanged', () => {
    expect(rank([odd, good], data, null).map((o) => o.score.total)).toEqual([76, 82]);
  });
  it('keep the outfit worn today, however far down it is', () => {
    const many = Array.from({ length: 12 }, (_, i) => of(80 - i, 'PUFFER', 'T_SHIRT', 'JEANS'));
    const wears = [{ id: 1, date: localDay(), itemIds: odd.items.map((i) => i.id), createdAt: 1 }];
    const shown = rank([odd, ...many], { ...data, wears } as AppData, null);
    expect(shown).toContain(odd);
    expect(rank([odd, ...many], data, null)).not.toContain(odd);
  });
  it('look at more outfits when the wardrobe can clash', () => {
    expect(poolSize(data)).toBeGreaterThan(poolSize({ ...data, items: [piece('T_SHIRT'), piece('SHORTS')] }));
  });
  it('are not asked about either, when the app learns the taste', () => {
    expect(tasteRound([odd, good], [], 12)).toEqual([good]);
  });
  it('hold for the days of a week or a trip too', () => {
    expect(kinds(choose([[odd, good]])[0])).toEqual(kinds(good));
    expect(kinds(choose([[odd, of(70, 'PUFFER', 'T_SHIRT', 'JEANS')]])[0])).toContain('JEANS'); // also when it scores much less
  });
});
