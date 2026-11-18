// Port of domain/match/WeatherNeeds.kt
import { piecewise } from './color';
import {
  expectWet, fromCelsius, itemSlot, UNIT_SYMBOL,
  type Category, type ClothingItem, type Season, type Slot, type TemperatureUnit, type WeatherSnapshot,
} from './model';

export enum Band { HOT, WARM, MILD, COOL, CHILLY, COLD, FREEZING }

export const WARM_ACCESSORIES = new Set<Category>(['SCARF', 'BEANIE', 'GLOVES']);
const SLOT_WEIGHT: Partial<Record<Slot, number>> = { TOP: 1.0, BOTTOM: 0.8, ONE_PIECE: 1.5, MID_LAYER: 1.3, OUTERWEAR: 1.6 };
const DELICATE_WORDS = ['suede', 'canvas', 'satin', 'silk', 'mesh', 'espadrille', 'nubuck'];

export function itemWarmth(item: ClothingItem): number {
  const slot = itemSlot(item);
  if (slot === 'SHOES') return (item.warmth - 1) * 0.4;
  if (slot === 'ACCESSORY') return WARM_ACCESSORIES.has(item.category) ? item.warmth * 0.3 : 0.0;
  return item.warmth * (SLOT_WEIGHT[slot] ?? 1.0);
}

export function looksDelicate(item: ClothingItem): boolean {
  if (item.name == null) return false;
  const n = item.name.toLowerCase();
  return DELICATE_WORDS.some((w) => n.includes(w));
}

const TARGET_KNOTS = [
  [-10, 22], [-3, 19], [2, 16], [6, 13], [10, 10], [14, 7.5], [18, 5.5], [22, 4], [26, 3], [30, 2],
];

export class WeatherNeeds {
  readonly dressTempC: number;
  readonly band: Band;
  readonly wet: boolean;
  readonly snow: boolean;
  readonly windy: boolean;
  readonly targetWarmth: number;
  readonly seasons: Set<Season>;

  constructor(readonly weather: WeatherSnapshot) {
    const min = weather.dailyMinC;
    const max = weather.dailyMaxC;
    let t: number;
    if (min != null && max != null) t = 0.5 * weather.feelsLikeC + 0.3 * min + 0.2 * max;
    else if (min != null) t = 0.75 * weather.feelsLikeC + 0.25 * min;
    else if (max != null) t = 0.8 * weather.feelsLikeC + 0.2 * max;
    else t = weather.feelsLikeC;
    if (weather.windKph > 20) t -= Math.min(3.0, (weather.windKph - 20) / 12.0);
    this.dressTempC = t;
    this.band =
      t >= 26 ? Band.HOT : t >= 20 ? Band.WARM : t >= 14 ? Band.MILD : t >= 8 ? Band.COOL : t > 5 ? Band.CHILLY : t > -3 ? Band.COLD : Band.FREEZING;
    this.wet = expectWet(weather);
    this.snow = weather.condition === 'SNOW';
    this.windy = weather.windKph >= 35;
    this.targetWarmth = piecewise(t, TARGET_KNOTS);
    this.seasons = new Set<Season>(
      t >= 22 ? ['SUMMER'] : t >= 16 ? ['SPRING', 'SUMMER', 'AUTUMN'] : t >= 8 ? ['SPRING', 'AUTUMN'] : t >= 3 ? ['AUTUMN', 'WINTER', 'SPRING'] : ['WINTER'],
    );
  }

  get isColdish() {
    return this.band >= Band.CHILLY;
  }
  get needsOuterwear() {
    return this.band >= Band.COLD;
  }

  outfitWarmth(items: ClothingItem[]): number {
    let s = 0;
    for (const i of items) s += itemWarmth(i);
    return s;
  }

  itemFactor(item: ClothingItem): number {
    let f = 1.0;
    const t = this.dressTempC;
    switch (itemSlot(item)) {
      case 'OUTERWEAR':
        if (t >= 26) f *= item.warmth >= 4 ? 0.1 : 0.35;
        else if (t >= 22 && item.warmth >= 4) f *= 0.2;
        else if (t >= 18 && item.warmth >= 5) f *= 0.5;
        break;
      case 'MID_LAYER':
        if (t >= 26 && item.warmth >= 2) f *= item.warmth >= 3 ? 0.3 : 0.6;
        else if (t >= 22 && item.warmth >= 4) f *= 0.45;
        break;
      case 'BOTTOM':
        if (item.category === 'SHORTS') {
          if (t < 10) f *= 0.3;
          else if (t < 15) f *= 0.55;
        }
        if (item.warmth >= 3) {
          if (t >= 28) f *= 0.68;
          else if (t >= 25) f *= 0.82;
        }
        break;
      case 'TOP':
        if (item.category === 'TANK_TOP' && t < 14) f *= 0.75;
        break;
      case 'SHOES':
        if (item.category === 'SANDALS') {
          if (t < 10) f *= 0.3;
          else if (t < 16) f *= 0.6;
        }
        if (this.wet) f *= this.wetShoeFactor(item);
        if (this.snow && item.category !== 'BOOTS') f *= 0.75;
        break;
      case 'ACCESSORY':
        if (t >= 20 && WARM_ACCESSORIES.has(item.category)) f *= 0.4;
        break;
      default:
        break;
    }
    if (item.seasons.length > 0 && !item.seasons.some((s) => this.seasons.has(s))) f *= 0.85;
    return f;
  }

  thinTopOnly(items: ClothingItem[]): boolean {
    if (!this.needsOuterwear) return false;
    if (items.some((i) => itemSlot(i) === 'MID_LAYER' || itemSlot(i) === 'ONE_PIECE')) return false;
    const top = items.find((i) => itemSlot(i) === 'TOP');
    if (!top) return false;
    return top.warmth <= 1;
  }

  wetShoeFactor(item: ClothingItem): number {
    if (item.category === 'SANDALS') return 0.35;
    if (looksDelicate(item)) return 0.55;
    if (item.waterResistant) return 1.0;
    return 0.78;
  }

  fit(items: ClothingItem[]): number {
    const w = this.outfitWarmth(items);
    const target = this.targetWarmth;
    const outer = items.find((i) => itemSlot(i) === 'OUTERWEAR');
    const mid = items.find((i) => itemSlot(i) === 'MID_LAYER');
    let diff = w - target;
    if (diff > 0 && outer) diff = Math.max(0.0, diff - 0.5 * itemWarmth(outer));
    const sigma = diff < 0 ? 2.5 + 0.12 * target : 2.5 + 0.2 * target;
    let f = Math.exp(-(diff / sigma) * (diff / sigma));
    for (const i of items) f *= this.itemFactor(i);
    if (this.needsOuterwear && !outer) f *= 0.35;
    if (this.needsOuterwear && outer && outer.warmth <= 2 && !mid) f *= 0.6;
    if (this.thinTopOnly(items)) f *= this.band === Band.FREEZING ? 0.6 : 0.72;
    if (this.needsOuterwear && !items.some((i) => WARM_ACCESSORIES.has(i.category))) f *= this.band === Band.FREEZING ? 0.82 : 0.92;
    if (this.wet) {
      if (outer && outer.waterResistant) f = Math.min(1.0, f * 1.1);
      else if (outer) f *= 0.82;
      else if (this.dressTempC < 24) f *= 0.55;
      else f *= 0.9;
    }
    return Math.min(1, Math.max(0, f));
  }

  tempLabel(unit: TemperatureUnit): string {
    return `${Math.round(fromCelsius(unit, this.weather.feelsLikeC))}${UNIT_SYMBOL[unit]}`;
  }
}
