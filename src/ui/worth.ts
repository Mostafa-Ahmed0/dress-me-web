// What clothes cost, and what that makes each time they are worn.
import { MAX_PRICE, type ClothingItem } from '../engine/model';
import type { WearStat } from './wear';

/**
 * A price as people write it: "49", "49,95", "1.299,50", "\u20ac 20", Arabic digits. 0 for nothing (no price), null if it is none.
 * A separator before three digits groups thousands.
 */
export function parsePrice(text: string): number | null {
  let t = text.trim().replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/\u066b/g, '.').replace(/\u066c/g, ',').replace(/[\p{Sc}\s']/gu, '');
  if (!t) return 0;
  if (!/^\d+([.,]\d+)*$/.test(t)) return null;
  const cents = /[.,](\d{1,2})$/.exec(t);
  const whole = cents ? t.slice(0, -cents[0].length) : t;
  if (!/^\d+$/.test(whole) && !/^\d{1,3}([.,]\d{3})+$/.test(whole)) return null;
  t = whole.replace(/[.,]/g, '') + (cents ? `.${cents[1]}` : '');
  const price = Number(t);
  return price <= MAX_PRICE ? price : null;
}

/** "22.50", "1,200": no currency, the app does not ask for one. */
export const showMoney = (n: number, locale?: string) => n.toLocaleString(locale, Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const costPerWear = (item: Pick<ClothingItem, 'price'>, worn: number): number | null => (item.price && worn > 0 ? item.price / worn : null);

/** The pieces that cost least each time, cheapest first. */
export function bestValue(items: ClothingItem[], stats: Map<number, WearStat>): { item: ClothingItem; each: number }[] {
  return items.flatMap((item) => {
    const each = costPerWear(item, stats.get(item.id)?.count ?? 0);
    return each == null ? [] : [{ item, each }];
  }).sort((a, b) => a.each - b.each);
}
