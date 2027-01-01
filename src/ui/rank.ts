// The order in which outfits are suggested: the engine's score, less for clothes worn in the last days or that
// do not go together, and the user's own taste.
import { clash } from '../engine/clash';
import type { Formality, Outfit } from '../engine/model';
import { rateOutfit } from '../data/db';
import { toast, type AppData } from './store';
import { byTaste, ratingOf } from './taste';
import { seasonAt, seasonPenalty } from './season';
import { localDay, preferFresh, recencyPenalty, wearStats, wornOn } from './wear';

const SHOWN = 10;
/** With thumbs given, the season to go by or clothes that clash, more outfits are fetched, so that good ones can move up and others drop off. */
export const poolSize = (data: AppData, seasonal = false) => (data.ratings.length || seasonal || clash(data.items) ? 4 * SHOWN : SHOWN);

/** [seasonal]: there is no weather to go by, so the time of year counts. */
export function rank(outfits: Outfit[], data: AppData, occasion: Formality | null, seasonal = false): Outfit[] {
  const season = seasonal ? seasonAt(new Date()) : null;
  if (!data.ratings.length && !seasonal && !clash(data.items)) return preferFresh(outfits, data.wears);
  const stats = wearStats(data.wears);
  const today = localDay();
  const ordered = byTaste(outfits, data.items, data.ratings, occasion, (o) => recencyPenalty(o.items, stats, today) + seasonPenalty(o.items, season) + clash(o.items));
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
