// Before buying: what the user already has that is much like it.
import { distance } from '../engine/color';
import { dominantColor, kindOf, type ClothingItem } from '../engine/model';

/** Tells apart black and navy (0.077), but not two blacks or tan and camel (0.009). */
const SAME_COLOUR = 0.07;

/** Of the same kind, pattern and nearly the same main colour, the nearest first. */
export function alike(wish: ClothingItem, items: ClothingItem[]): ClothingItem[] {
  const colour = dominantColor(wish);
  if (colour == null) return [];
  const away = (i: ClothingItem) => distance(colour, dominantColor(i)!);
  return items
    .filter((i) => i.id !== wish.id && kindOf(i) === kindOf(wish) && i.pattern === wish.pattern && dominantColor(i) != null && away(i) < SAME_COLOUR)
    .sort((a, b) => away(a) - away(b));
}
export const alikeText = (n: number) => (n === 0 ? null : n === 1 ? 'You have one like it' : `You have ${n} like it`);
