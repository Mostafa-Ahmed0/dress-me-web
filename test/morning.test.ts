// The morning reminder of the Android app: what it is told to say, and how it is switched on.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newItem } from '../src/engine/model';
import { canRemind, daysToTell, reminderAt, setReminder, tellReminder } from '../src/ui/morning';
import { planDay, saveWeek } from '../src/data/week';

const WHITE = 0xfff4f4f2, NAVY = 0xff1f2a44, BLACK = 0xff111111;
const item = (id: number, category: 'SHIRT' | 'CHINOS' | 'SNEAKERS', argb: number) => newItem({ id, category, colors: [{ argb, proportion: 1 }] });
const shirt = item(1, 'SHIRT', WHITE), chinos = item(2, 'CHINOS', NAVY), shoes = item(3, 'SNEAKERS', BLACK);
const data = { items: [shirt, chinos, shoes], owned: [shirt, chinos, shoes], wears: [] as { id: number; date: string; itemIds: number[]; createdAt: number }[] };
const TODAY = '2027-01-04', NEXT = '2027-01-05';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

describe('the morning reminder', () => {
  it('names the outfit planned for a day, and what the day is for', () => {
    saveWeek(planDay(planDay({ days: {}, occasions: {} }, TODAY, [1, 2, 3]), NEXT, [1, 2], "Anna's wedding"), TODAY);
    const says = daysToTell(data, TODAY);
    expect(Object.keys(says)).toEqual([TODAY, NEXT]);
    expect(says[TODAY]).toMatch(/^White shirt, .*chinos, black sneakers$/i);
    expect(says[NEXT]).toMatch(/^Anna's wedding: white shirt, .*chinos$/i);
  });
  it('is quiet on a day already logged, and says nothing of an outfit that can no longer be worn', () => {
    saveWeek(planDay(planDay({ days: {}, occasions: {} }, TODAY, [1, 2, 3]), NEXT, [1, 99]), TODAY);
    expect(daysToTell({ ...data, wears: [{ id: 1, date: TODAY, itemIds: [1, 2], createdAt: 1 }] }, TODAY)).toEqual({ [TODAY]: '' });
  });
  it('names no outfit of the app with a piece in the wash, and says so for one the user chose', () => {
    const LATER = '2027-01-06';
    const washed = { ...shirt, away: true }, wash = { ...data, items: [washed, chinos, shoes], owned: [washed, chinos, shoes] };
    const planned = { itemIds: [1, 2, 3], skipped: [] };
    saveWeek({ days: { [TODAY]: planned, [NEXT]: { ...planned, mine: true }, [LATER]: planned }, occasions: {} }, TODAY);
    const says = daysToTell(wash, TODAY);
    expect(Object.keys(says)).toEqual([NEXT, LATER]); // by then it is expected back
    expect(says[NEXT]).toMatch(/black sneakers\. In the wash: white shirt$/i);
    expect(says[LATER]).not.toContain('wash');
  });
  it('is only for an app that can', () => {
    expect(canRemind()).toBe(false);
    vi.stubGlobal('WardrobeApp', { version: () => '1.4' });
    expect(canRemind()).toBe(false);
    expect(reminderAt()).toBe('');
    tellReminder(data, TODAY); // nothing to tell
  });
  it('hands over the time and the days, and tells them again only while it is on', () => {
    let at = '';
    const remind = vi.fn((t: string) => { at = t; });
    vi.stubGlobal('WardrobeApp', { reminder: () => at, remind });
    tellReminder(data, TODAY);
    expect(remind).not.toHaveBeenCalled();
    setReminder('07:30', data, TODAY);
    expect(remind).toHaveBeenLastCalledWith('07:30', '{}');
    saveWeek(planDay({ days: {}, occasions: {} }, TODAY, [1, 2]), TODAY);
    tellReminder(data, TODAY);
    expect(JSON.parse(remind.mock.lastCall![1 as never])[TODAY]).toMatch(/shirt/);
    setReminder('', data, TODAY);
    expect(reminderAt()).toBe('');
  });
});
