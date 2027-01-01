// Puts the colours of a saved piece right that were those of the floor, once it is known what is piece and what is floor.
import { allCutouts, allItems, cutoutId, getFlag, getImage, getItem, setFlag, updateItem } from '../data/db';
import { deltaEArgb } from '../image/labColor';
import { photoPixels } from '../image/photo';
import { truer } from '../image/truer';
import { engine } from '../worker/client';

const EDGE = 128;
/** Further from what the photo gives than this, the colour was chosen by the user. */
const SAME = 5;
const coloursOf = async (picture: Blob) => {
  const { pixels, width, height } = await photoPixels(picture, EDGE);
  return engine.extractColors(pixels, width, height);
};

export async function rightColours(imageId: string, photo: Blob, cut: Blob): Promise<boolean> {
  const [read, piece] = [await coloursOf(photo), await coloursOf(cut)];
  const id = (await allItems()).find((i) => i.imageId === imageId)?.id;
  const item = id && (await getItem(id));
  if (!item || !item.colors.length || !read.length || deltaEArgb(item.colors[0].argb, read[0].argb) > SAME) return false;
  const colors = truer(item.colors, piece);
  if (colors) await updateItem({ ...item, colors });
  return !!colors;
}

const CHECKED_KEY = 'wm.coloursChecked';
/** The same, once, for the pieces that were saved before the app could tell. Returns how many were put right. */
export async function rightOlder(): Promise<number> {
  if (getFlag(CHECKED_KEY)) return 0;
  const cutouts = await allCutouts();
  let right = 0;
  for (const { imageId } of await allItems()) {
    if (!cutouts.has(cutoutId(imageId))) continue;
    const [photo, cut] = [await getImage(imageId), await getImage(cutoutId(imageId))];
    if (photo && cut && (await rightColours(imageId, photo, cut).catch(() => false))) right++;
  }
  setFlag(CHECKED_KEY, true);
  return right;
}
