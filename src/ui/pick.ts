import { itemSlot, type ClothingItem, type Slot } from '../engine/model';

/**
 * Adds [item] to the picked pieces, or takes it out again. An outfit has one piece of each kind (accessories
 * aside), and a dress stands in for top and bottom: what does not go together is swapped.
 */
export function pickPiece(picked: number[], item: ClothingItem, items: ClothingItem[]): number[] {
  if (picked.includes(item.id)) return picked.filter((id) => id !== item.id);
  const slot = itemSlot(item);
  const replaces: Slot[] = slot === 'ACCESSORY' ? [] : slot === 'ONE_PIECE' ? ['ONE_PIECE', 'TOP', 'BOTTOM'] : slot === 'TOP' || slot === 'BOTTOM' ? [slot, 'ONE_PIECE'] : [slot];
  const slots = new Map(items.map((i) => [i.id, itemSlot(i)]));
  return [...picked.filter((id) => !replaces.includes(slots.get(id)!)), item.id];
}
