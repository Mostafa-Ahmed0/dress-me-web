// Exact port of kotlin.random.Random(seed) (XorWowRandom), so k-means seeding matches the Kotlin app bit for bit.
export class KotlinRandom {
  private x: number;
  private y: number;
  private z: number;
  private w: number;
  private v: number;
  private addend: number;

  constructor(seed: number) {
    const s1 = seed | 0;
    const s2 = s1 >> 31;
    this.x = s1;
    this.y = s2;
    this.z = 0;
    this.w = 0;
    this.v = ~s1;
    this.addend = ((s1 << 10) ^ (s2 >>> 4)) | 0;
    for (let i = 0; i < 64; i++) this.nextInt();
  }

  nextInt(): number {
    let t = this.x;
    t = t ^ (t >>> 2);
    this.x = this.y;
    this.y = this.z;
    this.z = this.w;
    const v0 = this.v;
    this.w = v0;
    t = t ^ (t << 1) ^ v0 ^ (v0 << 4);
    this.v = t | 0;
    this.addend = (this.addend + 362437) | 0;
    return (t + this.addend) | 0;
  }

  nextBits(bitCount: number): number {
    return (this.nextInt() >>> (32 - bitCount)) & (-bitCount >> 31);
  }

  /** Random.nextInt(until) */
  nextIntUntil(until: number): number {
    return this.nextIntRange(0, until);
  }

  /** Random.nextInt(from, until) for ranges that fit in an Int. */
  nextIntRange(from: number, until: number): number {
    const n = (until - from) | 0;
    if (n <= 0) throw new Error('unsupported range');
    let rnd: number;
    if ((n & -n) === n) {
      rnd = this.nextBits(31 - Math.clz32(n));
    } else {
      let bits: number;
      let v: number;
      do {
        bits = this.nextInt() >>> 1;
        v = bits % n;
      } while (((bits - v + (n - 1)) | 0) < 0);
      rnd = v;
    }
    return from + rnd;
  }

  nextDouble(): number {
    const hi = this.nextBits(26);
    const lo = this.nextBits(27);
    return (hi * 134217728 + lo) / 9007199254740992;
  }

  nextFloat(): number {
    return Math.fround(this.nextBits(24) / 16777216);
  }
}
