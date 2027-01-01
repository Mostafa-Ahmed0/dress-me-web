// Web only: winter and summer clothes in one outfit, such as a down jacket over shorts. The score, which is the same
// as on Android, looks at the warmth of the whole outfit and can like it; here it only loses its place in the order.
import { itemSlot, type Category, type ClothingItem } from './model';

const SUMMERY: Category[] = ['SHORTS', 'SANDALS'];
const WINTRY: Category[] = ['SCARF', 'BEANIE', 'GLOVES'];
const POINTS = 14;

const isWintry = (i: ClothingItem) => (itemSlot(i) === 'OUTERWEAR' ? i.warmth >= 4 : WINTRY.includes(i.category) && i.warmth >= 3);

/** Points off when [items] hold both. */
export const clash = (items: ClothingItem[]): number => (items.some(isWintry) && items.some((i) => SUMMERY.includes(i.category)) ? POINTS : 0);
