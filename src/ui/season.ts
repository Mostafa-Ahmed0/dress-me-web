// The time of year, for when there is no weather: no shorts on top in January.
import { itemSlot, type Category, type ClothingItem, type Season } from '../engine/model';

/** How far the clock is ahead of UTC then, in minutes. */
function offset(at: Date, zone?: string): number {
  const part = (timeZone?: string) => new Date(at.toLocaleString('en-US', { timeZone })).getTime();
  return (part(zone) - part('UTC')) / 60_000;
}
const NORTH: Season[] = ['WINTER', 'WINTER', 'SPRING', 'SPRING', 'SPRING', 'SUMMER', 'SUMMER', 'SUMMER', 'AUTUMN', 'AUTUMN', 'AUTUMN', 'WINTER'];
/** Told from the clock change: clocks are ahead in summer. Null where they never change; there the seasons may not matter. */
export function seasonAt(now: Date, zone?: string): Season | null {
  try {
    const [january, july] = [0, 6].map((m) => offset(new Date(Date.UTC(now.getFullYear(), m, 15)), zone));
    if (january === july) return null;
    return NORTH[(now.getMonth() + (january < july ? 0 : 6)) % 12];
  } catch {
    return null;
  }
}

const SUMMERY: Category[] = ['SHORTS', 'SANDALS', 'TANK_TOP'];
const PER_PIECE = 12;
/** Points off for clothes that are wrong for the [season]. What the user said about a piece goes first. */
export function seasonPenalty(items: ClothingItem[], season: Season | null): number {
  if (season !== 'WINTER' && season !== 'SUMMER') return 0;
  const wrong = (i: ClothingItem) =>
    i.seasons.length ? !i.seasons.includes(season) : season === 'WINTER' ? SUMMERY.includes(i.category) : i.warmth >= 4 && itemSlot(i) !== 'SHOES';
  return PER_PIECE * items.filter(wrong).length;
}
