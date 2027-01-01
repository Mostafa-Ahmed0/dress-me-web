// Port of domain/match/OutfitScorer.kt (OutfitScorer, ReasonWriter, Labels).
import * as A from './analyzer';
import { familyPenalty, hueFamilies, isNeutralLab, lab, labDistance, pair, separation, temperature, distance } from './color';
import {
  CATEGORY, FORMALITY_NAME, SEASON_NAME, SEASONS, capFirst, dominantColor, formalityLevel, fround, isBusy, isTopOf, itemSlot, kindOf, shortName, wornAlone,
  type Category, type Kind, type ClothingItem, type Formality, type OutfitScore, type ReasonImpact, type ScoreReason, type Slot,
  type Undertone, type UserProfile, type WeatherSnapshot,
} from './model';
import { Band, WARM_ACCESSORIES, WeatherNeeds, looksDelicate } from './weather';

export interface MatchContext {
  profile: UserProfile;
  weather: WeatherSnapshot | null;
  targetFormality: Formality | null;
  /** Also suggest jumpers and hoodies without a top under them. Web only: the Android app does not. */
  jumperAlone?: boolean;
}

export interface Components {
  harmony: number | null;
  skin: number | null;
  favourite: number | null;
  weather: number | null;
  formality: number | null;
  total: number;
}

export const W_HARMONY = 0.32;
export const W_WEATHER = 0.26;
export const W_FORMALITY = 0.14;
export const W_SKIN = 0.14;
export const W_FAVOURITE = 0.14;
export const INCOMPLETE_FACTOR = 0.7;
export const FAV_RADIUS = 0.06;
export const AVOID_RADIUS = 0.08;
export const FACE_SLOTS = new Set<Slot>(['TOP', 'ONE_PIECE', 'MID_LAYER', 'OUTERWEAR']);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export function isCompleteItems(items: ClothingItem[]): boolean {
  const slots = new Set(items.map(itemSlot));
  const body = slots.has('ONE_PIECE') || ((slots.has('TOP') || items.some(wornAlone)) && slots.has('BOTTOM'));
  return body && slots.has('SHOES');
}

export interface WeightedColor {
  item: ClothingItem;
  argb: number;
  weight: number;
}

export class OutfitScorer {
  readonly needs: WeatherNeeds | null;
  readonly profile: UserProfile;
  readonly skinTone: number | null;
  readonly undertone: Undertone | null;
  private pairCache = new Map<number, number>();
  private skinCache = new Map<number, number>();
  private nameCache = new Map<number, string>();

  constructor(readonly context: MatchContext) {
    this.needs = context.weather ? new WeatherNeeds(context.weather) : null;
    this.profile = context.profile;
    this.skinTone = this.profile.skinTone;
    this.undertone = this.profile.undertone ?? (this.skinTone != null ? A.estimateUndertone(this.skinTone) : null);
  }

  pairHarmony(a: number, b: number): number {
    const x = a & 0xffffff;
    const y = b & 0xffffff;
    const key = x < y ? x * 0x1000000 + y : y * 0x1000000 + x;
    let v = this.pairCache.get(key);
    if (v === undefined) {
      v = A.harmonyPair(a, b);
      this.pairCache.set(key, v);
    }
    return v;
  }

  skinFit(color: number): number | null {
    if (this.skinTone == null) return null;
    const k = color & 0xffffff;
    let v = this.skinCache.get(k);
    if (v === undefined) {
      v = A.skinToneFit(color, this.skinTone, this.undertone);
      this.skinCache.set(k, v);
    }
    return v;
  }

  name(color: number): string {
    const k = color & 0xffffff;
    let v = this.nameCache.get(k);
    if (v === undefined) {
      v = A.nameOf(color);
      this.nameCache.set(k, v);
    }
    return v;
  }

  area(item: ClothingItem, hasMid: boolean, hasOuter: boolean): number {
    switch (itemSlot(item)) {
      case 'TOP':
        return hasMid && hasOuter ? 0.25 : hasOuter ? 0.4 : hasMid ? 0.55 : 1.0;
      case 'BOTTOM':
        return 0.9;
      case 'ONE_PIECE':
        return hasOuter ? 0.9 : 1.7;
      case 'MID_LAYER':
        return hasOuter ? 0.5 : 1.0;
      case 'OUTERWEAR':
        return 1.3;
      case 'SHOES':
        return 0.3;
      case 'ACCESSORY':
        switch (item.category) {
          case 'SCARF': return 0.3;
          case 'HAT': case 'BEANIE': return 0.2;
          case 'BAG': return 0.25;
          case 'GLOVES': return 0.1;
          default: return 0.08;
        }
    }
  }

  private faceWeight(item: ClothingItem, hasMid: boolean, hasOuter: boolean): number {
    switch (itemSlot(item)) {
      case 'TOP':
        return hasMid && hasOuter ? 0.3 : hasOuter ? 0.45 : hasMid ? 0.6 : 1.0;
      case 'ONE_PIECE':
        return hasOuter ? 0.6 : 1.0;
      case 'MID_LAYER':
        return hasOuter ? 0.6 : 0.9;
      case 'OUTERWEAR':
        return 1.0;
      case 'ACCESSORY':
        return item.category === 'SCARF' ? 1.2 : item.category === 'HAT' || item.category === 'BEANIE' ? 0.7 : 0.0;
      default:
        return 0.0;
    }
  }

  weightedColors(items: ClothingItem[]): WeightedColor[] {
    const hasMid = items.some((i) => itemSlot(i) === 'MID_LAYER');
    const hasOuter = items.some((i) => itemSlot(i) === 'OUTERWEAR');
    const out: WeightedColor[] = [];
    for (const item of items) {
      let sum = 0;
      for (const c of item.colors) sum += c.proportion;
      if (sum <= 0) continue;
      const a = this.area(item, hasMid, hasOuter);
      for (const c of item.colors) {
        if (c.proportion <= 0) continue;
        out.push({ item, argb: c.argb, weight: (a * c.proportion) / sum });
      }
    }
    return out;
  }

  colorHarmony(items: ClothingItem[], wc: WeightedColor[]): number | null {
    if (items.filter((i) => i.colors.length > 0).length < 2) return null;
    let sum = 0;
    let wsum = 0;
    let worst = 1.0;
    for (let i = 0; i < wc.length; i++) {
      for (let j = i + 1; j < wc.length; j++) {
        const x = wc[i];
        const y = wc[j];
        if (x.item === y.item) continue;
        const w = x.weight * y.weight;
        const h = this.pairHarmony(x.argb, y.argb);
        sum += w * h;
        wsum += w;
        if (w >= 0.04) worst = Math.min(worst, h);
      }
    }
    if (wsum <= 0) return null;
    const significant = wc.filter((w) => w.weight >= 0.12).map((w) => w.argb);
    const set = A.harmonySet(significant);
    let s = 0.55 * (sum / wsum) + 0.2 * worst + 0.25 * set;
    s -= this.patternPenalty(items);
    return clamp(s, 0, 1);
  }

  busyItems(items: ClothingItem[]) {
    return items.filter((i) => isBusy(i.pattern) && i.category !== 'BELT' && i.category !== 'BAG');
  }

  patternPenalty(items: ClothingItem[]): number {
    const busy = this.busyItems(items);
    if (busy.length <= 1) return 0.0;
    if (busy.length === 2) return this.patternsTied(busy[0], busy[1]) != null ? 0.04 : 0.15;
    return 0.25;
  }

  patternsTied(a: ClothingItem, b: ClothingItem): number | null {
    const t = fround(0.2);
    for (const x of a.colors) {
      for (const y of b.colors) {
        if (x.proportion >= t && y.proportion >= t && distance(x.argb, y.argb) < 0.08) return x.argb;
      }
    }
    return null;
  }

  skinComponent(items: ClothingItem[]): number | null {
    if (this.skinTone == null) return null;
    const hasMid = items.some((i) => itemSlot(i) === 'MID_LAYER');
    const hasOuter = items.some((i) => itemSlot(i) === 'OUTERWEAR');
    let sum = 0;
    let wsum = 0;
    for (const item of items) {
      const fw = this.faceWeight(item, hasMid, hasOuter);
      if (fw <= 0) continue;
      let psum = 0;
      for (const c of item.colors) psum += c.proportion;
      if (psum <= 0) continue;
      for (const c of item.colors) {
        const w = (fw * c.proportion) / psum;
        const f = this.skinFit(c.argb);
        if (f == null) continue;
        sum += w * f;
        wsum += w;
      }
    }
    return wsum > 0 ? clamp(sum / wsum, 0, 1) : null;
  }

  private presence(color: number, wc: WeightedColor[], total: number, radius: number): number {
    if (total <= 0) return 0.0;
    const target = lab(color);
    let s = 0;
    for (const c of wc) {
      const d = labDistance(lab(c.argb), target);
      if (d < radius) s += c.weight * (1 - (0.5 * d) / radius);
    }
    return s / total;
  }

  favouriteComponent(wc: WeightedColor[]): number | null {
    const favourites = this.profile.favoriteColors;
    const avoids = this.profile.avoidColors;
    if (favourites.length === 0 && avoids.length === 0) return null;
    let total = 0;
    for (const w of wc) total += w.weight;
    if (total <= 0) return null;
    let fav = 0.0;
    if (favourites.length) fav = Math.max(...favourites.map((f) => this.presence(f, wc, total, FAV_RADIUS)));
    let avoid = 0;
    for (const a of avoids) avoid += this.presence(a, wc, total, AVOID_RADIUS);
    const base = favourites.length ? 0.45 + 0.55 * Math.min(1.0, fav * 2.5) : 0.85;
    return clamp(base - 0.8 * Math.min(1.0, avoid * 4), 0, 1);
  }

  formalityComponent(items: ClothingItem[]): number | null {
    const core = items.filter((i) => itemSlot(i) !== 'ACCESSORY');
    if (core.length === 0) return null;
    const levels = core.map((i) => formalityLevel(i.formality));
    const spread = Math.max(...levels) - Math.min(...levels);
    let c = spread === 0 ? 1.0 : spread === 1 ? 0.86 : 0.5;
    const shoes = core.find((i) => itemSlot(i) === 'SHOES');
    const tailoredTop = core.some((i) => i.category === 'BLAZER' || (itemSlot(i) !== 'SHOES' && i.formality === 'FORMAL'));
    if (shoes?.category === 'SANDALS' && tailoredTop) c = Math.min(c, 0.2);
    if (shoes?.category === 'SNEAKERS' && core.some((i) => i.category === 'BLAZER')) c = Math.max(Math.min(c, 0.62), 0.55);
    if (core.some((i) => i.category === 'HOODIE') && core.some((i) => i.formality === 'FORMAL')) c = Math.min(c, 0.35);
    const target = this.context.targetFormality;
    if (target) {
      const tl = formalityLevel(target);
      const mean = avg(levels);
      c *= 1 - 0.35 * Math.abs(mean - tl);
      if (levels.some((l) => Math.abs(l - tl) >= 2)) c *= 0.7;
    }
    return clamp(c, 0, 1);
  }

  evaluate(items: ClothingItem[]): Components {
    const wc = this.weightedColors(items);
    const harmony = this.colorHarmony(items, wc);
    const skin = this.skinComponent(items);
    const fav = this.favouriteComponent(wc);
    const weather = this.needs ? this.needs.fit(items) : null;
    const formality = this.formalityComponent(items);
    let num = 0;
    let den = 0;
    const add = (v: number | null, w: number) => {
      if (v != null) {
        num += v * w;
        den += w;
      }
    };
    add(harmony, W_HARMONY);
    add(weather, W_WEATHER);
    add(formality, W_FORMALITY);
    add(skin, W_SKIN);
    add(fav, W_FAVOURITE);
    let total = den > 0 ? (100 * num) / den : 0.0;
    if (!isCompleteItems(items)) total *= INCOMPLETE_FACTOR;
    total += Math.min(2.0, items.filter((i) => i.favorite).length * 1.0);
    return { harmony, skin, favourite: fav, weather, formality, total: clamp(total, 0, 100) };
  }

  score(items: ClothingItem[]): OutfitScore {
    const c = this.evaluate(items);
    const f = (v: number | null) => (v == null ? null : clamp(fround(v), 0, 1));
    return {
      total: clamp(Math.round(c.total), 0, 100),
      colorHarmony: f(c.harmony),
      skinToneFit: f(c.skin),
      favoriteColorFit: f(c.favourite),
      weatherFit: f(c.weather),
      formalityCoherence: f(c.formality),
      reasons: new ReasonWriter(this, items, c).write(),
    };
  }
}

// ------------------------------------------------------------------ Labels

const PLURAL = new Set<Kind>([
  'JOGGERS', 'CROPPED_TROUSERS', 'DUNGAREES', 'SUNGLASSES',
  'JEANS', 'TROUSERS', 'CHINOS', 'SHORTS', 'LEGGINGS', 'SNEAKERS', 'BOOTS', 'DRESS_SHOES', 'LOAFERS', 'SANDALS', 'HEELS', 'GLOVES',
]);

const NOUNS: Partial<Record<Kind, string>> = {
  SNEAKERS: 'sneakers', SWEATER: 'jumper', HOODIE: 'hoodie', LONG_SLEEVE_TOP: 'long-sleeve top', TANK_TOP: 'tank top',
  LIGHT_JACKET: 'jacket', COAT: 'coat', PUFFER: 'puffer jacket', RAINCOAT: 'raincoat', HAT: 'hat', LOAFERS: 'loafers',
};

const CLASSICS: [string, string, string][] = [
  ['navy', 'camel', 'Navy and camel are a classic pairing'],
  ['navy', 'tan', 'Navy and tan are a timeless smart-casual pairing'],
  ['navy', 'white', 'Navy and white always looks crisp'],
  ['navy', 'off-white', 'Navy and off-white is a softer take on a crisp classic'],
  ['navy', 'grey', 'Navy and grey is a quietly smart combination'],
  ['navy', 'light grey', 'Navy and light grey is a quietly smart combination'],
  ['navy', 'khaki', 'Navy and khaki is a classic preppy pairing'],
  ['navy', 'stone', 'Navy and stone is a classic preppy pairing'],
  ['navy', 'beige', 'Navy and beige is a classic, easy pairing'],
  ['black', 'white', 'Black and white is sharp and timeless'],
  ['black', 'camel', 'Black and camel feels polished and expensive'],
  ['charcoal', 'white', 'Charcoal and white is clean and modern'],
  ['grey', 'white', 'Grey and white is clean and understated'],
  ['denim blue', 'white', 'Denim and white is the easiest casual pairing there is'],
  ['light denim', 'white', 'Light denim and white is fresh and easy'],
  ['denim blue', 'camel', 'Denim and camel is a warm, relaxed classic'],
  ['olive', 'tan', 'Olive and tan is an easy earthy combination'],
  ['olive', 'camel', 'Olive and camel is an easy earthy combination'],
  ['olive', 'white', 'Olive and white is fresh and relaxed'],
  ['olive', 'navy', 'Olive and navy is a smart, understated mix'],
  ['burgundy', 'grey', 'Burgundy and grey is a rich but restrained pairing'],
  ['burgundy', 'navy', 'Burgundy and navy is a rich, smart pairing'],
  ['burgundy', 'camel', 'Burgundy and camel is warm and refined'],
  ['camel', 'white', 'Camel and white looks fresh and polished'],
  ['camel', 'cream', 'Camel and cream is soft, tonal and refined'],
  ['chocolate brown', 'cream', 'Chocolate brown and cream is rich and warm'],
  ['light blue', 'navy', 'Light blue and navy is a crisp tonal pairing'],
  ['light blue', 'white', 'Light blue and white looks fresh'],
  ['grey', 'black', 'Grey and black is sleek and minimal'],
  ['charcoal', 'black', 'Charcoal and black is moody and minimal'],
  ['rust', 'denim blue', 'Rust and denim is a warm, easy contrast'],
  ['mustard', 'navy', 'Mustard and navy is a confident, balanced contrast'],
  ['forest green', 'camel', 'Forest green and camel is rich and autumnal'],
  ['blush', 'grey', 'Blush and grey is soft and modern'],
];

export const Labels = {
  noun(c: Kind): string {
    return NOUNS[c] ?? shortName(c);
  },
  isPlural(c: Kind): boolean {
    return PLURAL.has(c);
  },
  label(item: ClothingItem, name: (c: number) => string): string {
    const c = dominantColor(item);
    if (c == null) return Labels.noun(kindOf(item));
    return `${name(c)} ${Labels.noun(kindOf(item))}`;
  },
  patterned(item: ClothingItem, name: (c: number) => string): string {
    const adj = item.pattern === 'STRIPED' ? 'striped' : item.pattern === 'CHECKED' ? 'checked' : item.pattern === 'PRINTED' ? 'printed' : 'patterned';
    const base = `${adj} ${Labels.noun(kindOf(item))}`;
    const c = dominantColor(item);
    return c != null ? `${name(c)} ${base}` : base;
  },
  be(item: ClothingItem): string {
    return Labels.isPlural(kindOf(item)) ? 'are' : 'is';
  },
  withArticle(colourName: string, c: Category): string {
    const phrase = `${colourName} ${Labels.noun(c)}`;
    if (Labels.isPlural(c)) return phrase;
    return 'aeiou'.includes(phrase[0].toLowerCase()) ? `an ${phrase}` : `a ${phrase}`;
  },
  list(parts: string[]): string {
    if (parts.length === 0) return '';
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
    return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  },
  classic(a: string, b: string): string | null {
    if (a === b) return null;
    for (const [x, y, t] of CLASSICS) if ((x === a && y === b) || (x === b && y === a)) return t;
    return null;
  },
};

// ------------------------------------------------------------------ ReasonWriter

interface Cand {
  text: string;
  impact: ReasonImpact;
  salience: number;
}

export class ReasonWriter {
  private out: Cand[] = [];
  private wc: WeightedColor[];

  constructor(private s: OutfitScorer, private items: ClothingItem[], private c: Components) {
    this.wc = s.weightedColors(items);
  }

  private add(text: string, impact: ReasonImpact, salience: number) {
    if (!this.out.some((o) => o.text === text)) this.out.push({ text, impact, salience });
  }

  write(): ScoreReason[] {
    this.completeness();
    this.colours();
    this.patterns();
    this.weather();
    this.skin();
    this.favourites();
    this.formality();
    const chosen = [...this.out].sort((a, b) => b.salience - a.salience).slice(0, 5);
    if (chosen.length < 2) {
      for (const f of this.fallbacks()) if (chosen.length < 2 && !chosen.some((c) => c.text === f.text)) chosen.push(f);
    }
    return chosen.map((c) => ({ text: c.text, impact: c.impact }));
  }

  private label = (item: ClothingItem) => Labels.label(item, (c) => this.s.name(c));
  private dom = (item: ClothingItem) => dominantColor(item)!;
  private itemIn = (slot: Slot) => this.items.find((i) => itemSlot(i) === slot);

  private byArea(): [string, number][] {
    const m = new Map<string, number>();
    for (const w of this.wc) {
      const n = this.s.name(w.argb);
      m.set(n, (m.get(n) ?? 0) + w.weight);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  private completeness() {
    const slots = new Set(this.items.map(itemSlot));
    const missing: string[] = [];
    if (!slots.has('ONE_PIECE')) {
      if (!slots.has('TOP') && !this.items.some(wornAlone)) missing.push('a top');
      if (!slots.has('BOTTOM')) missing.push('a bottom');
    }
    if (!slots.has('SHOES')) missing.push('shoes');
    if (missing.length) this.add(`Needs ${missing.join(' and ')} to be wearable`, 'NEGATIVE', 10.0);
  }

  private colours() {
    const h = this.c.harmony;
    if (h == null) return;
    const s = this.s;
    const items = this.items;
    const hasMid = items.some((i) => itemSlot(i) === 'MID_LAYER');
    const hasOuter = items.some((i) => itemSlot(i) === 'OUTERWEAR');
    const visible = items
      .filter((i) => i.colors.length > 0 && itemSlot(i) !== 'ACCESSORY')
      .sort((a, b) => s.area(b, hasMid, hasOuter) - s.area(a, hasMid, hasOuter));
    const mainColours = this.byArea().filter((e) => e[1] >= 0.12).map((e) => e[0]);

    const significantLabs = this.wc.filter((w) => w.weight >= 0.12).map((w) => lab(w.argb));
    const families = hueFamilies(significantLabs);
    if (families.length >= 4) {
      const names = [...new Set(this.wc.filter((w) => w.weight >= 0.12 && !isNeutralLab(lab(w.argb))).map((w) => s.name(w.argb)))].slice(0, 4);
      this.add(`${capFirst(Labels.list(names))} are too many competing colours`, 'NEGATIVE', 9.0);
    } else if (families.length === 3 && familyPenalty(significantLabs) > 0) {
      this.add('Three strong colours make this a busy look', 'NEGATIVE', 6.0);
    }

    const accents = visible.filter((i) => !isNeutralLab(lab(this.dom(i))));
    const neutrals = visible.filter((i) => isNeutralLab(lab(this.dom(i))));
    let leading = new Set<ClothingItem>();
    if (accents.length === 1 && neutrals.length > 0 && h >= 0.7) {
      const accent = accents[0];
      const ns = [...new Set(neutrals.map((n) => s.name(this.dom(n))))].slice(0, 2);
      let text: string;
      if (itemSlot(accent) === 'SHOES') {
        const verb = Labels.isPlural(kindOf(accent)) ? 'add' : 'adds';
        text = `The ${this.label(accent)} ${verb} a touch of colour to the ${Labels.list(ns)}`;
      } else {
        const verb = ns.length > 1 ? 'let' : 'lets';
        text = `${capFirst(Labels.list(ns))} ${verb} the ${this.label(accent)} stand out`;
      }
      this.add(text, 'POSITIVE', 6.5);
      leading = new Set([...neutrals, accent]);
    } else if (visible.length >= 2) {
      const a = visible[0];
      const b = visible.slice(1).find((x) => s.name(this.dom(x)) !== s.name(this.dom(a)));
      if (!b) {
        if (mainColours.length === 1) this.add(`Head-to-toe ${mainColours[0]} looks sleek and deliberate`, 'POSITIVE', 6.5);
      } else {
        leading = new Set([a, b]);
        const neutralNames = [...new Set(neutrals.map((n) => s.name(this.dom(n))))];
        const classic = Labels.classic(s.name(this.dom(a)), s.name(this.dom(b)));
        if (classic == null && accents.length === 0 && neutralNames.length >= 3 && h >= 0.75) {
          this.add(`An all-neutral palette of ${Labels.list(neutralNames.slice(0, 3))} is easy to wear`, 'POSITIVE', 5.5);
        } else {
          this.describePair(a, b);
        }
      }
    }

    let worst: [ClothingItem, ClothingItem, number] | null = null;
    for (let i = 0; i < visible.length; i++) {
      for (let j = i + 1; j < visible.length; j++) {
        const hv = s.pairHarmony(this.dom(visible[i]), this.dom(visible[j]));
        if (worst == null || hv < worst[2]) worst = [visible[i], visible[j], hv];
      }
    }
    if (worst) {
      const [x, y, hv] = worst;
      if (hv < 0.5 && !(leading.has(x) && leading.has(y))) {
        const info = pair(lab(this.dom(x)), lab(this.dom(y)));
        const text =
          info.scheme === 'NEAR_MISS'
            ? `The ${this.label(x)} and ${this.label(y)} are close but don't quite match, which can look accidental`
            : `The ${this.label(x)} and ${this.label(y)} clash`;
        this.add(text, 'NEGATIVE', 8.5);
      }
    }
  }

  private describePair(a: ClothingItem, b: ClothingItem): boolean {
    const s = this.s;
    const ca = this.dom(a);
    const cb = this.dom(b);
    const na = s.name(ca);
    const nb = s.name(cb);
    const la = lab(ca);
    const lb = lab(cb);
    const info = pair(la, lb);
    const score = s.pairHarmony(ca, cb);
    const cl = Labels.classic(na, nb);
    if (cl) {
      this.add(cl, 'POSITIVE', 7.5);
      return true;
    }
    const p = `${capFirst(na)} and ${nb}`;
    switch (info.scheme) {
      case 'SAME':
        break;
      case 'TONAL':
        if (score >= 0.7) this.add(`${p} are tonal shades, which looks polished`, 'POSITIVE', 6.5);
        break;
      case 'NEUTRALS':
        if (Math.abs(la.l - lb.l) >= 0.3) this.add(`${p} give a clean, high-contrast base`, 'POSITIVE', 5.0);
        else this.add(`${p} are a relaxed neutral pairing`, 'POSITIVE', 4.0);
        break;
      case 'NEUTRAL_ACCENT': {
        const neutral = isNeutralLab(la) ? a : b;
        const accent = neutral === a ? b : a;
        this.add(`The ${s.name(this.dom(neutral))} keeps the ${this.label(accent)} grounded`, 'POSITIVE', 5.0);
        break;
      }
      case 'ANALOGOUS':
        if (score >= 0.66) this.add(`${p} sit side by side on the colour wheel, so they blend easily`, 'POSITIVE', 6.0);
        else this.add(`${p} are close neighbours but a little loud together`, 'NEUTRAL', 4.0);
        break;
      case 'COMPLEMENTARY':
        if (score >= 0.62) this.add(`${p} are opposites, so each makes the other pop`, 'POSITIVE', 6.0);
        else this.add(`${p} are a loud complementary contrast`, 'NEGATIVE', 6.0);
        break;
      case 'SPLIT_COMPLEMENTARY':
      case 'TRIADIC':
        if (score >= 0.6) this.add(`${p} make a bold but balanced contrast`, 'POSITIVE', 5.5);
        else this.add(`${p} are a bold, tricky combination`, 'NEGATIVE', 5.5);
        break;
      case 'NEAR_MISS':
        this.add(`${p} are close but don't quite match, which can look accidental`, 'NEGATIVE', 8.0);
        break;
      case 'CLASH':
        this.add(`${p} compete for attention`, 'NEGATIVE', 7.5);
        break;
    }
    return false;
  }

  private patterns() {
    const s = this.s;
    const busy = s.busyItems(this.items);
    const nm = (c: number) => s.name(c);
    if (busy.length === 1 && (this.c.harmony ?? 0.0) >= 0.65) {
      this.add(
        `The ${Labels.patterned(busy[0], nm)} ${Labels.be(busy[0])} the only pattern, so ` +
          `${Labels.isPlural(kindOf(busy[0])) ? 'they stand' : 'it stands'} out without clashing`,
        'POSITIVE',
        4.5,
      );
    } else if (busy.length === 2) {
      const tie = s.patternsTied(busy[0], busy[1]);
      if (tie != null) this.add(`Two patterns, but the shared ${s.name(tie)} ties them together`, 'NEUTRAL', 5.0);
      else
        this.add(
          `The ${Labels.patterned(busy[0], nm)} and ${Labels.patterned(busy[1], nm)} are two busy patterns fighting each other`,
          'NEGATIVE',
          8.0,
        );
    } else if (busy.length >= 3) {
      this.add('Three patterns at once is too busy', 'NEGATIVE', 8.5);
    }
  }

  private weather() {
    const needs = this.s.needs;
    if (!needs) return;
    const items = this.items;
    const temp = needs.tempLabel(this.s.profile.temperatureUnit);
    const warmthDiff = needs.outfitWarmth(items) - needs.targetWarmth;
    const outer = this.itemIn('OUTERWEAR');
    const mid = this.itemIn('MID_LAYER');
    const shoes = this.itemIn('SHOES');
    const bottom = this.itemIn('BOTTOM');
    const warmAcc = items.filter((i) => WARM_ACCESSORIES.has(i.category));
    const wf = this.c.weather ?? 0.0;

    if (needs.band <= Band.WARM) {
      const heavy = outer ?? (mid && mid.warmth >= 3 ? mid : undefined);
      if (heavy && needs.itemFactor(heavy) < 0.7) {
        this.add(`The ${this.label(heavy)} is too warm for ${temp}`, 'NEGATIVE', 9.0);
      } else if (bottom && bottom.warmth >= 3 && needs.dressTempC >= 25) {
        this.add(
          `${capFirst(this.label(bottom))} will feel heavy at ${temp}; something lighter on the legs would be cooler`,
          'NEGATIVE',
          needs.dressTempC >= 28 ? 8.5 : 6.0,
        );
      } else if (warmthDiff <= 1.5) {
        this.add(`Light and breathable for ${temp}`, 'POSITIVE', 6.5);
      }
    } else if (needs.band === Band.MILD) {
      const layer = outer ?? (mid && !isTopOf(mid, items) ? mid : undefined);
      if (warmthDiff < -3) this.add(`Could feel cool at ${temp}; a light layer would help`, 'NEGATIVE', 6.0);
      else if (warmthDiff > 5) this.add(`Likely too warm for a mild ${temp}`, 'NEGATIVE', 6.0);
      else if (layer) this.add(`The ${this.label(layer)} is an easy layer for ${temp}`, 'POSITIVE', 5.5);
      else this.add(`Just right for a mild ${temp}`, 'POSITIVE', 5.0);
    } else {
      const warmest = outer ?? mid;
      const coldTolerance = -(2.5 + 0.12 * needs.targetWarmth) * 0.6;
      const top = this.itemIn('TOP');
      if (needs.needsOuterwear && !outer) {
        this.add(`Too light for ${temp}; add a warm coat`, 'NEGATIVE', 9.5);
      } else if (needs.thinTopOnly(items) && top) {
        const lt = this.label(top);
        this.add(
          `${'aeiou'.includes(lt[0]) ? 'An' : 'A'} ${lt} alone under the ${Labels.noun(kindOf(outer!))} will feel cold at ${temp}; add a jumper`,
          'NEGATIVE',
          9.0,
        );
      } else if (warmthDiff < coldTolerance && !mid && (outer == null || outer.warmth <= 3)) {
        this.add(`Could be chilly at ${temp}; add a jumper`, 'NEGATIVE', 8.0);
      } else if (warmthDiff < coldTolerance) {
        this.add(`Might not be quite warm enough for ${temp}`, 'NEGATIVE', 7.0);
      } else if (warmest) {
        const extras = warmAcc.slice(0, 1).map(this.label);
        const w = Labels.list([this.label(warmest), ...extras]);
        this.add(`Warm enough for ${temp} with the ${w}`, 'POSITIVE', 7.0 + wf);
      } else {
        this.add(`Warm enough for ${temp}`, 'POSITIVE', 5.0);
      }
      if (needs.band >= Band.COLD && warmAcc.length === 0 && outer) {
        this.add(`A scarf or beanie would help at ${temp}`, 'NEUTRAL', 3.0);
      }
    }

    if (needs.wet) {
      const dryOuter = outer && outer.waterResistant ? outer : undefined;
      const dryShoes = shoes && shoes.waterResistant && shoes.category !== 'SANDALS' && !looksDelicate(shoes) ? shoes : undefined;
      if (dryOuter && dryShoes) this.add(`The ${this.label(dryOuter)} and ${this.label(dryShoes)} will keep you dry`, 'POSITIVE', 8.0);
      else if (dryOuter) this.add(`The water-resistant ${this.label(dryOuter)} keeps the rain off`, 'POSITIVE', 7.0);
      else if (dryShoes) this.add(`${capFirst(this.label(dryShoes))} cope well with wet streets`, 'POSITIVE', 6.0);
      if (shoes && shoes.category === 'SANDALS') this.add('Sandals will get soaked in the rain', 'NEGATIVE', 9.0);
      else if (shoes && looksDelicate(shoes)) this.add(`The ${this.label(shoes)} won't like the rain`, 'NEGATIVE', 8.5);
      if (!dryOuter && needs.dressTempC < 24) this.add('Nothing here keeps the rain off; add a raincoat', 'NEGATIVE', 7.5);
    }
    if (needs.windy && outer && needs.band >= Band.MILD) {
      this.add(`The ${this.label(outer)} helps against the wind`, 'POSITIVE', 3.0);
    }
    const offSeason = items.find((i) => i.seasons.length > 0 && !i.seasons.some((s) => needs.seasons.has(s)));
    if (offSeason) {
      const first = [...offSeason.seasons].sort((a, b) => SEASONS.indexOf(a) - SEASONS.indexOf(b))[0];
      const season = SEASON_NAME[first].toLowerCase();
      this.add(`The ${this.label(offSeason)} ${Labels.be(offSeason)} really ${'aeiou'.includes(season[0]) ? 'an' : 'a'} ${season} piece`, 'NEGATIVE', 4.0);
    }
  }

  private skin() {
    if (this.c.skin == null) return;
    const s = this.s;
    const skin = s.skinTone;
    if (skin == null) return;
    const items = this.items;
    const hasMid = items.some((i) => itemSlot(i) === 'MID_LAYER');
    const hasOuter = items.some((i) => itemSlot(i) === 'OUTERWEAR');
    const rank = (i: ClothingItem) => {
      switch (itemSlot(i)) {
        case 'OUTERWEAR': return 3;
        case 'ACCESSORY': return 4;
        case 'MID_LAYER': return hasOuter ? 1 : 3;
        default: return hasMid || hasOuter ? 0 : 3;
      }
    };
    const nearFace = items
      .filter((i) => FACE_SLOTS.has(itemSlot(i)) || i.category === 'SCARF' || i.category === 'HAT' || i.category === 'BEANIE')
      .filter((i) => i.colors.length > 0)
      .sort((a, b) => rank(b) - rank(a));
    if (nearFace.length === 0) return;
    const scored = nearFace.slice(0, 3).map((i) => [i, s.skinFit(this.dom(i)) ?? 0.5] as [ClothingItem, number]);
    let bi = 0;
    let wi = 0;
    for (let k = 1; k < scored.length; k++) {
      if (scored[k][1] > scored[bi][1]) bi = k;
      if (scored[k][1] < scored[wi][1]) wi = k;
    }
    const best = scored[bi];
    const worst = scored[wi];
    const und = s.undertone;
    if (best[1] >= 0.72) {
      const colour = capFirst(s.name(this.dom(best[0])));
      const text =
        und === 'WARM' ? `${colour} flatters your warm undertone`
          : und === 'COOL' ? `${colour} flatters your cool undertone`
            : `${colour} near your face suits your colouring`;
      this.add(text, 'POSITIVE', 6.0 + best[1]);
    }
    if (worst[1] <= 0.4 && wi !== bi) {
      const argb = this.dom(worst[0]);
      const colour = capFirst(s.name(argb));
      const l = lab(argb);
      const sep = separation(l, lab(skin));
      const t = temperature(l);
      const text =
        sep < 0.5 ? `${colour} is close to your skin tone and may wash you out`
          : und === 'WARM' && t < -0.2 ? `${colour} can look harsh against your warm undertone`
            : und === 'COOL' && t > 0.2 ? `${colour} can look sallow against your cool undertone`
              : `${colour} isn't your most flattering shade near the face`;
      this.add(text, 'NEGATIVE', 6.0);
    } else if (worst[1] <= 0.4 && scored.length === 1) {
      this.add(`${capFirst(s.name(this.dom(worst[0])))} isn't your most flattering shade near the face`, 'NEGATIVE', 5.5);
    }
  }

  private favourites() {
    let total = 0;
    for (const w of this.wc) total += w.weight;
    if (total <= 0) return;
    const share = (color: number, radius: number): [number, number | null] => {
      const t = lab(color);
      let sum = 0;
      let match: number | null = null;
      for (const w of this.wc) {
        if (labDistance(lab(w.argb), t) < radius) {
          sum += w.weight;
          match = w.argb;
        }
      }
      return [sum / total, match];
    };
    const pick = (list: number[], radius: number, min: number) => {
      let best: [number, number | null] | null = null;
      for (const c of list) {
        const sh = share(c, radius);
        if (sh[0] >= min && (best == null || sh[0] > best[0])) best = sh;
      }
      return best;
    };
    const fav = pick(this.s.profile.favoriteColors, FAV_RADIUS, 0.05);
    if (fav) this.add(`Features your favourite ${this.s.name(fav[1]!)}`, 'POSITIVE', 6.5);
    const av = pick(this.s.profile.avoidColors, AVOID_RADIUS, 0.03);
    if (av) this.add(`Includes ${this.s.name(av[1]!)}, a colour you'd rather avoid`, 'NEGATIVE', 8.0);
  }

  private formality() {
    const core = this.items.filter((i) => itemSlot(i) !== 'ACCESSORY');
    if (core.length === 0) return;
    const shoes = this.itemIn('SHOES');
    const blazer = core.find((i) => i.category === 'BLAZER');
    const formalPiece = core.find((i) => itemSlot(i) !== 'SHOES' && i.formality === 'FORMAL');
    if (shoes?.category === 'SANDALS' && (blazer ?? formalPiece)) {
      this.add(`Sandals are too casual for the ${this.label((blazer ?? formalPiece)!)}`, 'NEGATIVE', 8.5);
    } else if (shoes?.category === 'SNEAKERS' && blazer) {
      this.add("Sneakers with a blazer is a relaxed mix some will love and others won't", 'NEUTRAL', 5.0);
    } else if (core.some((i) => i.category === 'HOODIE') && formalPiece) {
      this.add(`A hoodie undercuts the tailored ${this.label(formalPiece)}`, 'NEGATIVE', 7.0);
    } else {
      const levels = core.map((i) => formalityLevel(i.formality));
      const mx = Math.max(...levels);
      const mn = Math.min(...levels);
      if (mx - mn >= 2) {
        const casual = core.find((i) => formalityLevel(i.formality) === mn)!;
        const dressy = core.find((i) => formalityLevel(i.formality) === mx)!;
        this.add(`The ${this.label(casual)} ${Labels.be(casual)} much more casual than the ${this.label(dressy)}`, 'NEGATIVE', 6.5);
      }
    }
    const target = this.s.context.targetFormality;
    if (target) {
      const tl = formalityLevel(target);
      const mean = avg(core.map((i) => formalityLevel(i.formality)));
      const occasion = FORMALITY_NAME[target].toLowerCase();
      if (Math.abs(mean - tl) < 0.4) this.add(`Pitched right for a ${occasion} occasion`, 'POSITIVE', 5.5);
      else if (mean < tl - 0.6) this.add(`Too casual for a ${occasion} occasion`, 'NEGATIVE', 7.0);
      else if (mean > tl + 0.6) this.add(`Dressier than a ${occasion} occasion needs`, 'NEGATIVE', 6.0);
    }
  }

  private fallbacks(): Cand[] {
    const f: Cand[] = [];
    const names = this.byArea().map((e) => e[0]).slice(0, 3);
    if (names.length === 0) f.push({ text: "Colours couldn't be read from the photos, so colour advice is limited", impact: 'NEUTRAL', salience: 0 });
    else if (names.length === 1) f.push({ text: `Built around a single colour, ${names[0]}`, impact: 'NEUTRAL', salience: 0 });
    else f.push({ text: `Keeps to a simple palette of ${Labels.list(names)}`, impact: 'NEUTRAL', salience: 0 });
    const core = this.items.filter((i) => itemSlot(i) !== 'ACCESSORY');
    if (core.length && new Set(core.map((i) => i.formality)).size === 1) {
      f.push({ text: `Every piece sits at the same ${FORMALITY_NAME[core[0].formality].toLowerCase()} level`, impact: 'POSITIVE', salience: 0 });
    }
    if (this.s.needs == null) f.push({ text: 'No weather yet, so this is judged on colour and style alone', impact: 'NEUTRAL', salience: 0 });
    f.push({ text: `A straightforward combination of ${Labels.list(this.items.slice(0, 3).map(this.label))}`, impact: 'NEUTRAL', salience: 0 });
    return f;
  }
}

export { CATEGORY };
