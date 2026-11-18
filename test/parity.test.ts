// Parity with the Kotlin engine: the scenarios of SampleOutputTest.kt, compared against the stdout
// captured from `gradlew testDebugUnitTest --tests "*SampleOutputTest*"` (test/golden/kotlin-sample-output.txt).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nameOf, personalPalette } from '../src/engine/analyzer';
import { findGaps, gapsForOutfit, outfitsAround, outfitsForWeather } from '../src/engine/engine';
import { dominantColor, displayName, emptyProfile, gapTitle, itemSlot, makeOutfit, type GapSuggestion, type Outfit } from '../src/engine/model';
import * as F from './fixtures';

const f2 = (v: number | null) => (v == null ? 'null' : v.toFixed(2));

function render(title: string, outfits: Outfit[], gapsTitle: string, gaps: GapSuggestion[]): string {
  let s = `=== ${title} ===\n`;
  outfits.slice(0, 5).forEach((o, i) => {
    const sc = o.score;
    s += `${i + 1}. [${sc.total}] ` + o.items.map((it) => `${displayName(it)} (${dominantColor(it) != null ? nameOf(dominantColor(it)!) : '?'})`).join(' + ') + '\n';
    s += `   harmony=${f2(sc.colorHarmony)} skin=${f2(sc.skinToneFit)} fav=${f2(sc.favoriteColorFit)} weather=${f2(sc.weatherFit)} formality=${f2(sc.formalityCoherence)}\n`;
    for (const r of sc.reasons) s += `   ${r.impact === 'POSITIVE' ? '+' : r.impact === 'NEGATIVE' ? '-' : '~'} ${r.text}\n`;
  });
  s += `--- ${gapsTitle} ---\n`;
  for (const g of gaps.slice(0, 5)) s += `   [${g.priority}] ${gapTitle(g)}: ${g.reason}\n`;
  return s;
}

export function sampleOutput(): string {
  const p1 = { ...F.warmProfile, favoriteColors: [F.c(F.BURGUNDY)] };
  const c1 = { profile: p1, weather: F.weather(4.0, { condition: 'DRIZZLE', precip: 70, wind: 22.0, min: 2.0, max: 8.0 }), targetFormality: null };
  const o1 = outfitsForWeather(F.wardrobe, c1);
  const noCoat = F.wardrobe.filter((i) => i !== F.camelCoat && i !== F.blackPuffer);
  const g1 = findGaps(noCoat, c1);

  const p2 = { ...F.coolProfile, avoidColors: [F.c(F.ORANGE)] };
  const c2 = { profile: p2, weather: F.weather(30.0, { min: 22.0, max: 31.0 }), targetFormality: null };
  const o2 = outfitsForWeather(F.wardrobe, c2);
  const g2 = findGaps(F.wardrobe, c2);

  const c3 = { profile: emptyProfile(), weather: F.weather(16.0, { condition: 'PARTLY_CLOUDY', precip: 20 }), targetFormality: 'SMART_CASUAL' as const };
  const o3 = outfitsAround(F.navyBlazer, F.wardrobe, c3);
  const g3 = [
    ...(o3.length ? gapsForOutfit(o3[0], F.wardrobe, c3) : []),
    ...gapsForOutfit(makeOutfit([F.navyBlazer, F.whiteShirt, F.charcoalTrousers]), F.wardrobe.filter((i) => itemSlot(i) !== 'SHOES'), c3),
  ];

  const text =
    render('Scenario 1: 4°C drizzle (feels 4, range 2..8, wind 22 km/h), warm undertone, favourite burgundy', o1, 'Gaps (wardrobe without the camel coat and puffer)', g1) +
    '\n' + render('Scenario 2: 30°C sun, cool undertone, avoids orange', o2, 'Gaps (full wardrobe)', g2) +
    '\n' + render('Scenario 3: outfits around the navy blazer, 16°C, smart casual, no skin profile', o3, 'Gaps for the top outfit, then for blazer + white shirt + charcoal trousers with no shoes owned', g3);
  const palettes = F.SKIN_TONES.map(([label, tone, u]) => `   ${label}: ` + personalPalette({ ...emptyProfile(), skinTone: tone, undertone: u }).map((x) => x.name).join(', ')).join('\n');
  return text + '\n=== Personal palettes ===\n' + palettes + '\n';
}

interface Block {
  title: string;
  outfits: { header: string; items: string; total: number; comps: (number | null)[]; reasons: string[] }[];
  gaps: string[];
}

function parse(text: string): { blocks: Block[]; palettes: string[] } {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: Block[] = [];
  const palettes: string[] = [];
  let cur: Block | null = null;
  let inGaps = false;
  let inPal = false;
  for (const line of lines) {
    if (line.startsWith('=== Personal palettes')) { inPal = true; continue; }
    if (inPal) { if (line.trim()) palettes.push(line.trim()); continue; }
    if (line.startsWith('=== ')) { cur = { title: line, outfits: [], gaps: [] }; blocks.push(cur); inGaps = false; continue; }
    if (!cur || !line.trim()) continue;
    if (line.startsWith('--- ')) { inGaps = true; continue; }
    if (inGaps) { cur.gaps.push(line.trim()); continue; }
    const m = /^(\d+)\. \[(\d+)\] (.*)$/.exec(line);
    if (m) { cur.outfits.push({ header: line, items: m[3], total: Number(m[2]), comps: [], reasons: [] }); continue; }
    const o = cur.outfits[cur.outfits.length - 1];
    if (line.trim().startsWith('harmony=')) {
      o.comps = [...line.matchAll(/=(\S+)/g)].map((x) => (x[1] === 'null' ? null : Number(x[1])));
    } else o.reasons.push(line.trim());
  }
  return { blocks, palettes };
}

const golden = parse(readFileSync(new URL('./golden/kotlin-sample-output.txt', import.meta.url), 'utf8'));
const mine = parse(sampleOutput());

describe('engine parity with Kotlin SampleOutputTest', () => {
  it('has the same three scenarios', () => {
    expect(mine.blocks.map((b) => b.title)).toEqual(golden.blocks.map((b) => b.title));
  });
  golden.blocks.forEach((gb, bi) => {
    describe(gb.title.replace(/=/g, '').trim(), () => {
      it('top-5 outfits: same garments in the same order', () => {
        expect(mine.blocks[bi].outfits.map((o) => o.items)).toEqual(gb.outfits.map((o) => o.items));
      });
      it('totals within ±1 and components within ±0.01', () => {
        gb.outfits.forEach((go, i) => {
          const mo = mine.blocks[bi].outfits[i];
          expect(Math.abs(mo.total - go.total), `outfit ${i + 1} total`).toBeLessThanOrEqual(1);
          go.comps.forEach((v, k) => {
            if (v == null) expect(mo.comps[k]).toBeNull();
            else expect(Math.abs((mo.comps[k] as number) - v), `outfit ${i + 1} component ${k}`).toBeLessThanOrEqual(0.0100001);
          });
        });
      });
      it('identical reason sentences', () => {
        expect(mine.blocks[bi].outfits.map((o) => o.reasons)).toEqual(gb.outfits.map((o) => o.reasons));
      });
      it('same gap titles (and reasons)', () => {
        const title = (s: string) => s.substring(0, s.indexOf(':'));
        expect(mine.blocks[bi].gaps.map(title)).toEqual(gb.gaps.map(title));
        // Known, documented difference: Kotlin orders tied partners ("your X and Y", both worn in the
        // same best outfit, so equal scores) by HashMap iteration order, which depends on identity hash
        // codes of enum constants and is not reproducible. The web port keeps insertion order, so the
        // two partner names are compared as a set.
        const norm = (s: string) => s.replace(/your ([^,]+?) and ([^,]+?)(,|$)/, (_m, a: string, b: string, e: string) => `your ${[a, b].sort().join(' and ')}${e}`);
        expect(mine.blocks[bi].gaps.map(norm)).toEqual(gb.gaps.map(norm));
      });
    });
  });
  it('same personal palettes for the 12 fixture skin tones', () => {
    expect(mine.palettes).toEqual(golden.palettes);
  });
});
