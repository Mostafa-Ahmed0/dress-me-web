// A planned trip stays until it is over: what is ticked off, and what to wear each day.
import { beforeEach, expect, it, vi } from 'vitest';
import { makeOutfit } from '../src/engine/model';
import { changeDay, dropTrip, inBag, loadTrip, outfitThere, tripNow, turnedDays, withForecast, restoreTrip, saveTrip, type StoredTrip } from '../src/data/trip';
import { dressShoes, loafers, navyTee, jeans, weather, whiteTee } from './fixtures';

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) });
});
const score = { ...makeOutfit([whiteTee]).score, total: 88 };
const day = (date: string, ...items: { id: number }[]) => ({ date, weather: weather(20), itemIds: items.map((i) => i.id), score });
const trip: StoredTrip = {
  place: { name: 'Rome', latitude: 41.9, longitude: 12.5 } as StoredTrip['place'], style: 'LIGHT', occasion: null, packed: [jeans.id],
  days: [day('2027-01-03', whiteTee, jeans, dressShoes), day('2027-01-04', navyTee, jeans, dressShoes)],
};

it('is there until its last day is over', () => {
  saveTrip(trip);
  expect(loadTrip('2027-01-01')).toMatchObject(trip);
  expect(loadTrip('2027-01-04')).toMatchObject(trip);
  expect(loadTrip('2027-01-05')).toBeNull();
  dropTrip();
  expect(loadTrip('2027-01-01')).toBeNull();
});
it('gives back the outfits and the packing list', () => {
  const plan = restoreTrip(trip, [whiteTee, navyTee, jeans, dressShoes]);
  expect(plan.days.map((d) => d.outfit?.score.total)).toEqual([88, 88]);
  expect(plan.packing.find((p) => p.item.id === jeans.id)?.days).toEqual([0, 1]);
  expect(plan.packing).toHaveLength(4);
});
it('leaves out a piece that was deleted since, and the score it had a part in', () => {
  const plan = restoreTrip(trip, [whiteTee, jeans, dressShoes]);
  expect(plan.days[1].outfit?.items.map((i) => i.id)).toEqual([jeans.id, dressShoes.id]);
  expect(plan.days[1].outfit?.score.total).toBe(0);
  expect(plan.packing).toHaveLength(3);
});
it('is not broken by what cannot be read', () => {
  localStorage.setItem('wm.trip', '{"days":3}');
  expect(loadTrip('2027-01-01')).toBeNull();
});
it('knows when one is there, and what is in the suitcase then', () => {
  saveTrip(trip);
  expect(tripNow('2027-01-02')).toBeNull();
  expect(tripNow('2027-01-03')).toMatchObject(trip);
  expect(tripNow('2027-01-05')).toBeNull();
  expect(inBag(trip, [whiteTee, navyTee, jeans, dressShoes, loafers])).toEqual([whiteTee, navyTee, jeans, dressShoes]);
  saveTrip({ ...trip, home: '2027-01-03' }); // leaves in the evening
  expect(tripNow('2027-01-03')).toBeNull();
  expect(tripNow('2027-01-04')).not.toBeNull();
  const all = [whiteTee, navyTee, jeans, dressShoes];
  const there = loadTrip('2027-01-02');
  expect(outfitThere(there, '2027-01-02', all)).toBeUndefined();
  expect(outfitThere(there, '2027-01-03', all), 'that day at home').toBeUndefined();
  expect(outfitThere(there, '2027-01-04', all)?.outfit?.items).toEqual([navyTee, jeans, dressShoes]);
});
it('takes over a new forecast, and knows which days it no longer suits', () => {
  const fits = (n: number) => ({ ...score, weatherFit: n });
  const t = { ...trip, days: trip.days.map((d) => ({ ...d, score: fits(0.9), fit: 0.9 })) };
  const [one, two] = t.days;
  expect(withForecast(t, [{ date: one.date, weather: one.weather, itemIds: one.itemIds, score: fits(0.9) }]), 'nothing worth keeping').toBe(t);
  const cold = { ...two.weather, temperatureC: 4, dailyMinC: 1, dailyMaxC: 6 };
  const now = withForecast(t, [{ date: two.date, weather: cold, itemIds: two.itemIds, score: fits(0.3) }]);
  expect(now.days[1]).toMatchObject({ weather: cold, fit: 0.9, score: { weatherFit: 0.3 } });
  expect(turnedDays(now, '2027-01-01')).toEqual([two.date]);
  expect(turnedDays(now, '2027-01-05')).toEqual([]);
  expect(turnedDays(trip, '2027-01-01'), 'planned before this was kept').toEqual([]);
  // For an outfit that was changed meanwhile the score is not right.
  expect(withForecast(t, [{ date: two.date, weather: cold, itemIds: [1], score: fits(0.3) }])).toBe(t);
  expect(turnedDays(changeDay(now, two.date, makeOutfit([whiteTee], fits(0.4))), '2027-01-01')).toEqual([]);
});
