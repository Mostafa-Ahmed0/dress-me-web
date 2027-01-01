// Trip planner (engine/trip.ts); the same cases run on Android in TripPlannerTest.kt.
import { describe, expect, it } from 'vitest';
import { emptyProfile, isComplete, makeOutfit, outfitKey, slotOf, type Outfit } from '../src/engine/model';
import { another, choose, FRESH, MAX_DROP, PACK, planTrip, rewornTops } from '../src/engine/trip';
import { parseTripForecast, tripForecastUrl } from '../src/data/weather';
import { wardrobe, weather, whiteTee, navyTee, greyTee } from './fixtures';

const scored = (o: Outfit, total: number): Outfit => ({ ...o, score: { ...o.score, total } });

describe('trip planner', () => {
  it('another outfit for one day comes from the suitcase, unless something new is clearly better', () => {
    const [navy, grey] = [scored(makeOutfit([navyTee]), 87), scored(makeOutfit([greyTee]), 88)];
    const white = scored(makeOutfit([whiteTee]), 90);
    const others = [makeOutfit([navyTee])];
    expect(another([white, grey, navy], others, [outfitKey(white)])).toBe(navy); // grey is 1 better, but a new piece costs 6 and the same top again 4
    expect(another([white, scored(grey, 95), navy], others, [outfitKey(white)])?.items).toEqual(grey.items);
    expect(another([white, grey, navy], others, [white, navy].map(outfitKey))).toBe(grey);
    expect(another([white], others, [outfitKey(white)])).toBeNull();
  });
  it('prefers re-using packed pieces over a slightly better new outfit', () => {
    const a = scored(makeOutfit([whiteTee]), 90);
    const b = scored(makeOutfit([navyTee]), 89); // white is new (+6), navy re-worn (+4) and 1 point lower: 5 < 6
    // Day 0 can only wear navy; day 1 slightly prefers white but navy is already packed.
    const picks = choose([[b], [a, b]]);
    expect(picks.map((p) => p?.items[0].id)).toEqual([navyTee.id, navyTee.id]);
  });
  it('never drops more than MAX_DROP below the best outfit of a day', () => {
    const best = scored(makeOutfit([whiteTee]), 95);
    const poor = scored(makeOutfit([greyTee]), 95 - MAX_DROP - 1);
    const picks = choose([[poor], [best, poor]]);
    expect(picks[1]?.items[0].id).toBe(whiteTee.id);
  });
  it('re-wearing a top costs, so a long trip rotates tops when it can', () => {
    const tees = [whiteTee, navyTee, greyTee].map((t) => scored(makeOutfit([t]), 90));
    const picks = choose([tees, tees, tees, tees]);
    const counts = new Map<number, number>();
    picks.forEach((p) => counts.set(p!.items[0].id, (counts.get(p!.items[0].id) ?? 0) + 1));
    // Each new top costs 6; wearing one twice costs 4, three times 8: two tops twice each is cheapest.
    expect([...counts.values()].sort()).toEqual([2, 2]);
  });
  it('fresh tops: a different top every day while there are enough, then repeats evenly', () => {
    const tees = [whiteTee, navyTee, greyTee].map((t, i) => scored(makeOutfit([t]), 90 - 5 * i));
    const tops = (n: number) => choose(Array(n).fill(tees), FRESH).map((p) => p!.items[0].id);
    expect(new Set(tops(3)).size).toBe(3);
    expect(tops(5).map((id, _i, all) => all.filter((x) => x === id).length).sort()).toEqual([1, 2, 2, 2, 2]);
    expect(rewornTops(choose(Array(3).fill(tees), FRESH))).toBe(0);
    expect(rewornTops(choose(Array(5).fill(tees), FRESH))).toBe(2);
  });
  it('packing light, nothing worn next to the skin is worn a third day while something else will do', () => {
    // A dress that suits best, and two tops a good deal behind it, each needing trousers in the bag too.
    const dress = scored(makeOutfit([{ ...whiteTee, id: 901, category: 'DRESS' }]), 90);
    const trousers = { ...whiteTee, id: 902, category: 'TROUSERS' as const };
    const others = [navyTee, greyTee].map((t) => scored(makeOutfit([t, trousers]), 78));
    const days = (n: number) => choose(Array(n).fill([dress, ...others]), PACK).filter((o) => o === dress).length;
    expect(days(2)).toBe(2);
    expect(days(4)).toBe(2);
    expect(choose(Array(4).fill([dress]), PACK)).toEqual(Array(4).fill(dress)); // there is nothing else
  });
  it('a trip of four cold days is not four times the same outfit', () => {
    const days = [0, 1, 2, 3].map((i) => ({ date: `2026-12-${16 + i}`, weather: weather(3, { min: 0, max: 5 }) }));
    const worn = planTrip(wardrobe, emptyProfile(), days).packing.filter((p) => ['TOP', 'ONE_PIECE'].includes(slotOf(p.item.category)));
    expect(Math.max(...worn.map((p) => p.days.length))).toBeLessThanOrEqual(2);
  });
  it('plans for the occasion of the trip', () => {
    const days = [0, 1].map((i) => ({ date: `2026-12-${16 + i}`, weather: weather(18, { min: 13, max: 21 }) }));
    const level = (f: 'CASUAL' | 'FORMAL') => planTrip(wardrobe, emptyProfile(), days, { style: 'LIGHT', occasion: f }).days.flatMap((d) => d.outfit!.items).filter((i) => i.formality === 'FORMAL').length;
    expect(level('FORMAL')).toBeGreaterThan(level('CASUAL'));
  });
  it('plans a mixed-weather trip from the fixture wardrobe', () => {
    const days = [weather(24, { min: 18, max: 27 }), weather(12, { condition: 'RAIN', precip: 80, min: 9, max: 14 }), weather(18, { min: 13, max: 21 })]
      .map((w, i) => ({ date: `2026-12-${16 + i}`, weather: w }));
    const plan = planTrip(wardrobe, emptyProfile(), days);
    expect(plan.days.every((d) => d.outfit && isComplete(d.outfit))).toBe(true);
    const all = new Set(plan.days.flatMap((d) => d.outfit!.items.map((i) => i.id)));
    expect(plan.packing.map((p) => p.item.id).sort((a, b) => a - b)).toEqual([...all].sort((a, b) => a - b));
    // Packing is smaller than three separate outfits.
    const separate = plan.days.reduce((n, d) => n + d.outfit!.items.length, 0);
    expect(plan.packing.length).toBeLessThan(separate);
    // The rainy day gets outerwear.
    expect(plan.days[1].outfit!.items.some((i) => ['RAINCOAT', 'TRENCH_COAT', 'COAT', 'JACKET', 'PARKA', 'PUFFER'].includes(i.category))).toBe(true);
  });
});

describe('trip forecast', () => {
  it('builds the daily URL with rounded coordinates', () => {
    const u = new URL(tripForecastUrl(51.50741, -0.12779, '2026-12-16', '2026-12-18'));
    expect(u.searchParams.get('latitude')).toBe('51.51');
    expect(u.searchParams.get('longitude')).toBe('-0.13');
    expect(u.searchParams.get('start_date')).toBe('2026-12-16');
    expect(u.searchParams.get('end_date')).toBe('2026-12-18');
    expect(u.searchParams.get('current')).toBeNull();
  });
  it('parses days, weighting temperatures to daytime', () => {
    const days = parseTripForecast({
      daily: {
        time: ['2026-12-16', '2026-12-17'],
        weather_code: [61, 0],
        temperature_2m_min: [4, 6], temperature_2m_max: [9, 11],
        apparent_temperature_min: [1, 3], apparent_temperature_max: [6, 9],
        precipitation_probability_max: [85, 5], precipitation_sum: [6.2, 0],
        wind_speed_10m_max: [30, 10],
      },
    }, 'London', 1);
    expect(days).toHaveLength(2);
    expect(days[0].weather.feelsLikeC).toBeCloseTo(0.6 * 6 + 0.4 * 1);
    expect(days[0].weather.condition).toBe('RAIN');
    expect(days[0].weather.isRaining).toBe(true);
    expect(days[0].weather.windKph).toBeCloseTo(21);
    expect(days[1].weather.isRaining).toBe(false);
    expect(days[1].weather.dailyMinC).toBe(6);
  });
  it('rejects an empty forecast', () => {
    expect(() => parseTripForecast({ daily: { time: [] } }, null, 0)).toThrow();
  });
});
