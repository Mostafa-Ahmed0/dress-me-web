// The order in which outfits are suggested: the engine's score, less for clothes worn in the last days, and the
// user's own taste.
import type { Formality, Outfit } from '../engine/model';
import { rateOutfit } from '../data/db';
import { toast, type AppData } from './store';
import { byTaste, ratingOf } from './taste';
import { localDay, preferFresh, recencyPenalty, wearStats } from './wear';

const SHOWN = 10;
/** With thumbs given, more outfits are fetched, so that good ones can move up and others drop off the list. */
export const poolSize = (data: AppData) => (data.ratings.length ? 4 * SHOWN : SHOWN);

export function rank(outfits: Outfit[], data: AppData, occasion: Formality | null): Outfit[] {
  if (!data.ratings.length) return preferFresh(outfits, data.wears);
  const stats = wearStats(data.wears);
  const today = localDay();
  return byTaste(outfits, data.items, data.ratings, occasion, (o) => recencyPenalty(o.items, stats, today)).slice(0, SHOWN);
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
