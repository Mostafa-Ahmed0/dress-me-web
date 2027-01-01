// The order in which outfits are suggested: the engine's score, less for clothes worn in the last two weeks or that
// do not go together, and the user's own taste.
import { clash, outOfPlace } from '../engine/clash';
import { outfitKey, type ClothingItem, type Formality, type Outfit, type WeatherSnapshot } from '../engine/model';
import { rateOutfit } from '../data/db';
import { toast, type AppData } from './store';
import { byTaste, ratingOf } from './taste';
import { seasonAt, seasonPenalty } from './season';
import { localDay, recencyPenalty, repeatPenalty, rested, wearStats, wornOn } from './wear';

const SHOWN = 10;
/** With thumbs given, the season to go by or clothes that clash, more outfits are fetched, so that good ones can move up and others drop off. */
export const poolSize = (data: AppData, weather?: WeatherSnapshot | null) => (data.ratings.length || weather === null || clash(data.items, weather) ? 4 * SHOWN : SHOWN);

/** The outfits to choose from: the best of [items], and the best of those that were not worn lately. */
export async function pool(data: AppData, items: ClothingItem[], find: (from: ClothingItem[], limit: number) => Outfit[] | Promise<Outfit[]>, weather?: WeatherSnapshot | null): Promise<Outfit[]> {
  const size = poolSize(data, weather);
  const fresh = rested(items, data.wears);
  const [best, others] = await Promise.all([find(items, size), fresh === items ? [] : find(fresh, size)]);
  const have = new Set(best.map(outfitKey));
  return [...best, ...others.filter((o) => !have.has(outfitKey(o)))];
}

/** [weather]: null if there is none to go by, so that the time of year [on] that day counts; left out if it should not matter. */
export function rank(outfits: Outfit[], data: AppData, occasion: Formality | null, weather?: WeatherSnapshot | null, on = new Date()): Outfit[] {
  const season = weather === null ? seasonAt(on, undefined, data.profile.location?.latitude) : null;
  const stats = wearStats(data.wears);
  const today = localDay();
  const ordered = byTaste(outfits, data.owned, data.ratings, occasion, (o) => recencyPenalty(o.items, stats, today) + repeatPenalty(o.items, data.wears, today) + seasonPenalty(o.items, season) + clash(o.items, weather) + outOfPlace(o.items, occasion));
  // What is worn today stays on the list, however far down it is.
  return ordered.filter((o, i) => i < SHOWN || wornOn(data.wears, o.items.map((x) => x.id), today));
}

/** The thumbs of an outfit card. */
export function thumbs(o: Outfit, data: AppData, occasion: Formality | null) {
  const ids = o.items.map((i) => i.id);
  const failed = () => toast("Couldn't save that. Please try again.");
  const liked = ratingOf(data.ratings, ids)?.liked ?? null;
  return {
    liked,
    onRate: (next: boolean | null) => {
      rateOutfit(ids, next, occasion).then(() => {
        if (next == null) return;
        toast(next ? "You'll see more like this." : "You'll see less like this.", { label: 'Undo', run: () => void rateOutfit(ids, liked, occasion).catch(failed) });
      }, failed);
    },
  };
}
