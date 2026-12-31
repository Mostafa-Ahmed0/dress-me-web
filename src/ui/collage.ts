// One picture of an outfit to send to someone: the pieces side by side, their colours and names. It is drawn here,
// so nothing but what is visible in it leaves the device (no score, no place, no camera data).
import { nameOf } from '../engine/analyzer';
import { shortName, type ClothingItem, type Outfit } from '../engine/model';
import { cutoutId, getImage } from '../data/db';
import { cssColor, orderedItems, palette } from './format';
import { hasCutout } from './store';

export interface Rect { x: number; y: number; w: number; h: number }

/** Where each of [n] pieces goes: one or two rows, the larger pieces (which come first) in the shorter row. */
export function tiles(n: number, width: number, height: number, gap: number): Rect[] {
  const rows = n <= 2 ? [n] : [Math.floor(n / 2), Math.ceil(n / 2)];
  const h = (height - gap * (rows.length - 1)) / rows.length;
  return rows.flatMap((k, r) => {
    const w = (width - gap * (k - 1)) / k;
    return Array.from({ length: k }, (_, i) => ({ x: i * (w + gap), y: r * (h + gap), w, h }));
  });
}

/** Breaks [text] at spaces into at most [max] lines; what is left over becomes "…". */
export function wrap(text: string, width: number, max: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (!line || measure(next) <= width) line = next;
    else if (lines.length === max - 1) {
      while (line.includes(' ') && measure(line + '…') > width) line = line.slice(0, line.lastIndexOf(' '));
      return [...lines, line.replace(/,$/, '') + '…'];
    } else {
      lines.push(line);
      line = word;
    }
  }
  return [...lines, line];
}

/** "Camel coat, navy jumper, Dad's scarf". */
export function caption(items: ClothingItem[]): string {
  const text = items.map((i) => i.name || [i.colors.length ? nameOf(i.colors[0].argb) : '', shortName(i.category)].join(' ').trim()).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const W = 1080, PAD = 48, PICTURE = 1080, BAR = 20, LINE = 48;

export async function outfitPicture(outfit: Outfit): Promise<Blob> {
  const items = orderedItems(outfit);
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d')!;
  const font = '500 34px -apple-system, "Inter Variable", system-ui, sans-serif';
  await document.fonts?.load(font).catch(() => undefined);
  g.font = font;
  const lines = wrap(caption(items), W - 2 * PAD, 2, (s) => g.measureText(s).width);
  const textTop = PAD + PICTURE + 32 + BAR + 24;
  canvas.width = W;
  canvas.height = textTop + lines.length * LINE + PAD - 12;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, canvas.height);

  const places = tiles(items.length, W - 2 * PAD, PICTURE, 12);
  for (const [k, item] of items.entries()) {
    const { x, y, w, h } = places[k];
    const cut = hasCutout(item.imageId);
    const photo = await getImage(cut ? cutoutId(item.imageId) : item.imageId);
    g.save();
    g.translate(PAD + x, PAD + y);
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    g.fillStyle = photo || !item.colors.length ? '#e9eeec' : cssColor(item.colors[0].argb);
    g.fillRect(0, 0, w, h);
    const image = photo && (await createImageBitmap(photo).catch(() => null));
    if (image) {
      // A photo fills its tile; a garment without background stands free in it.
      const scale = cut ? 0.88 * Math.min(w / image.width, h / image.height) : Math.max(w / image.width, h / image.height);
      g.drawImage(image, (w - image.width * scale) / 2, (h - image.height * scale) / 2, image.width * scale, image.height * scale);
      image.close();
    }
    g.restore();
  }

  const colours = palette(outfit);
  const total = colours.reduce((s, c) => s + c.proportion, 0) || 1;
  let x = PAD;
  for (const c of colours) {
    const w = ((W - 2 * PAD) * c.proportion) / total;
    g.fillStyle = cssColor(c.argb);
    g.fillRect(x, PAD + PICTURE + 32, w, BAR);
    x += w;
  }
  g.font = font;
  g.fillStyle = '#15181a';
  g.textBaseline = 'top';
  lines.forEach((l, i) => g.fillText(l, PAD, textTop + i * LINE));
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/jpeg', 0.9));
}

/** Opens the phone's share menu with the picture; saves it as a download where that is not possible. */
export async function shareOutfit(outfit: Outfit): Promise<'shared' | 'saved' | 'closed'> {
  const file = new File([await outfitPicture(outfit)], 'outfit.jpg', { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'closed';
      // Refused (e.g. the picture took too long after the tap): a download still works.
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'saved';
}
