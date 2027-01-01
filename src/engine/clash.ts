// Web only: winter and summer clothes in one outfit, such as a down jacket over shorts, and bare legs or feet on a cool
// day. The score, which is the same as on Android, looks at the warmth of the whole outfit and can like both (a hoodie
// makes up for shorts); here they only lose their place in the order.
import { formalityLevel, itemSlot, kindOf, type Category, type ClothingItem, type Formality, type Kind, type WeatherSnapshot } from './model';
import { WeatherNeeds } from './weather';

const SUMMERY: Category[] = ['SHORTS', 'SANDALS'];
const WINTRY: Category[] = ['SCARF', 'BEANIE', 'GLOVES'];
const POINTS = 14;
/** From here on nobody minds bare legs; below it each degree costs more. */
const WARM_C = 20;
/** The same for bare ankles. */
const MILD_C = 15;
const PER_DEGREE = 3.5;

const SHIRTS: Kind[] = ['SHIRT', 'BLOUSE'];
const NOT_WITH_JOGGERS: Kind[] = [...SHIRTS, 'BLAZER', 'WAISTCOAT', 'DRESS_SHOES', 'LOAFERS', 'HEELS'];
const NOT_WITH_DUNGAREES: Kind[] = ['BLAZER', 'WAISTCOAT', 'DRESS_SHOES', 'LOAFERS', 'HEELS'];
const NOT_WITH_A_TIE: Kind[] = ['SHORTS', 'JOGGERS', 'LEGGINGS', 'DUNGAREES', 'HOODIE', 'SANDALS'];
const takesTie = (kinds: Set<Kind>) => SHIRTS.some((k) => kinds.has(k)) && !NOT_WITH_A_TIE.some((k) => kinds.has(k));
/** Whether the accessory [a] may be added to [items]: a tie only to a shirt, anything else always. */
export const mayAdd = (a: ClothingItem, items: ClothingItem[]): boolean => kindOf(a) !== 'TIE' || takesTie(new Set(items.map(kindOf)));
/** Points off for what the engine cannot know, since it takes joggers for trousers, a waistcoat for a cardigan and a tie for a belt. */
const mismatch = (kinds: Set<Kind>): number =>
  (kinds.has('TIE') && !takesTie(kinds) ? POINTS : 0) + (kinds.has('DUNGAREES') && NOT_WITH_DUNGAREES.some((k) => kinds.has(k)) ? POINTS : 0) +
  (kinds.has('JOGGERS') && NOT_WITH_JOGGERS.some((k) => kinds.has(k)) ? POINTS : 0) + (kinds.has('WAISTCOAT') && !SHIRTS.some((k) => kinds.has(k)) ? POINTS : 0);
/** Those of [list] in which nothing is worn with what it is not worn with; all, if there are none. */
export function together<T>(list: T[], itemsOf: (x: T) => ClothingItem[]): T[] {
  const fine = list.filter((x) => !mismatch(new Set(itemsOf(x).map(kindOf))));
  return fine.length ? fine : list;
}

const isWintry = (i: ClothingItem) => (itemSlot(i) === 'OUTERWEAR' ? i.warmth >= 4 : WINTRY.includes(i.category) && i.warmth >= 3);
const isSummery = (i: ClothingItem) => SUMMERY.includes(i.category);

/** Points off when [items] hold both, something summery and it is cool, or kinds that are not worn together. */
export function clash(items: ClothingItem[], weather?: WeatherSnapshot | null): number {
  const kinds = new Set(items.map(kindOf));
  const [bare, ankles] = [items.some(isSummery), kinds.has('CROPPED_TROUSERS')];
  const below = (limit: number) => (weather ? Math.min(POINTS, Math.max(0, limit - new WeatherNeeds(weather).dressTempC) * PER_DEGREE) : 0);
  return (bare && items.some(isWintry) ? POINTS : bare ? below(WARM_C) : ankles ? below(MILD_C) : 0) + mismatch(kinds);
}

const PER_MISFIT = 18;
/** Points off for pieces that are two steps too casual or too dressy for [occasion], such as trainers for a formal one. */
export const outOfPlace = (items: ClothingItem[], occasion: Formality | null): number =>
  (occasion ? PER_MISFIT * items.filter((i) => itemSlot(i) !== 'ACCESSORY' && Math.abs(formalityLevel(i.formality) - formalityLevel(occasion)) >= 2).length : 0);
