/** Seeded PRNG (mulberry32). State lives in a plain object so battles serialize and replay. */
export interface RngHolder {
  rng: number;
}

export class Rng {
  constructor(private holder: RngHolder) {}

  /** Float in [0, 1). */
  next(): number {
    let t = (this.holder.rng = (this.holder.rng + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  /** Integer in [min, max] inclusive. */
  range(min: number, max: number): number {
    return min + this.int(max - min + 1);
  }

  /** True with probability num/den. */
  chance(num: number, den: number): boolean {
    return this.int(den) < num;
  }
}

export function randomSeed(): number {
  return (Math.random() * 0x100000000) >>> 0;
}
