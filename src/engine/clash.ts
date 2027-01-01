// Web only: winter and summer clothes in one outfit, such as a down jacket over shorts, and bare legs or feet on a cool
// day. The score, which is the same as on Android, looks at the warmth of the whole outfit and can like both (a hoodie
// makes up for shorts); here they only lose their place in the order.
import { formalityLevel, itemSlot, type Category, type ClothingItem, type Formality, type WeatherSnapshot } from './model';
import { WeatherNeeds } from './weather';

const SUMMERY: Category[] = ['SHORTS', 'SANDALS'];
const WINTRY: Category[] = ['SCARF', 'BEANIE', 'GLOVES'];
const POINTS = 14;
/** From here on nobody minds bare legs; below it each degree costs more. */
const WARM_C = 20;
const PER_DEGREE = 3.5;

const isWintry = (i: ClothingItem) => (itemSlot(i) === 'OUTERWEAR' ? i.warmth >= 4 : WINTRY.includes(i.category) && i.warmth >= 3);
const isSummery = (i: ClothingItem) => SUMMERY.includes(i.category);

/** Points off when [items] hold both, or something summery and it is cool. */
export function clash(items: ClothingItem[], weather?: WeatherSnapshot | null): number {
  const bare = items.filter(isSummery).length;
  if (!bare) return 0;
  const cool = weather ? Math.min(POINTS, Math.max(0, WARM_C - new WeatherNeeds(weather).dressTempC) * PER_DEGREE) : 0;
  return Math.max(items.some(isWintry) ? POINTS : 0, cool);
}

const PER_MISFIT = 18;
/** Points off for pieces that are two steps too casual or too dressy for [occasion], such as trainers for a formal one. */
export const outOfPlace = (items: ClothingItem[], occasion: Formality | null): number =>
  (occasion ? PER_MISFIT * items.filter((i) => itemSlot(i) !== 'ACCESSORY' && Math.abs(formalityLevel(i.formality) - formalityLevel(occasion)) >= 2).length : 0);
