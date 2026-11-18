// Only runs when DUMP_DIR is set: writes the synthetic test images as raw pixels so the compiled
// Kotlin GarmentColorAnalysis can be run on exactly the same input (scripts/kotlin-golden).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { assortedCases, syntheticCases } from './synthetic';

const dir = process.env.DUMP_DIR;
describe.runIf(!!dir)('dump synthetic images', () => {
  it('writes <name>.bin (int32 BE: w, h, maxColors, pixels...)', () => {
    mkdirSync(dir!, { recursive: true });
    for (const c of [...syntheticCases(), ...assortedCases()]) {
      const buf = Buffer.alloc(12 + c.pixels.length * 4);
      buf.writeInt32BE(c.w, 0);
      buf.writeInt32BE(c.h, 4);
      buf.writeInt32BE(c.maxColors, 8);
      c.pixels.forEach((p, i) => buf.writeInt32BE(p | 0, 12 + i * 4));
      writeFileSync(join(dir!, c.name + '.bin'), buf);
    }
  });
});
