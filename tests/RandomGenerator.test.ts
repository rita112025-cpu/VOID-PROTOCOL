import { describe, expect, it } from 'vitest';
import { RandomGenerator, hashSeed } from '../src/core/RandomGenerator';

describe('RandomGenerator', () => {
  it('produces the same sequence for the same seed', () => {
    const a = new RandomGenerator('alpha');
    const b = new RandomGenerator('alpha');
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('produces different sequences for different seeds', () => {
    const a = new RandomGenerator('alpha');
    const b = new RandomGenerator('beta');
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).not.toEqual(seqB);
  });

  it('keeps next() within [0, 1) and int() within its inclusive bounds', () => {
    const rng = new RandomGenerator(42);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const f = rng.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const n = rng.int(3, 6);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
      seen.add(n);
    }
    expect([...seen].sort()).toEqual([3, 4, 5, 6]);
  });

  it('resumes the exact sequence from a saved state', () => {
    const rng = new RandomGenerator('save-me');
    rng.next();
    rng.next();
    const restored = RandomGenerator.fromState(rng.getState());
    expect(restored.next()).toBe(rng.next());
  });

  it('shuffle keeps every element and does not mutate the input', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const output = new RandomGenerator(7).shuffle(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...output].sort((x, y) => x - y)).toEqual(input);
  });

  it('rejects invalid ranges and empty picks', () => {
    const rng = new RandomGenerator(1);
    expect(() => rng.int(5, 1)).toThrow(RangeError);
    expect(() => rng.pick([])).toThrow(RangeError);
  });

  it('hashes strings deterministically', () => {
    expect(hashSeed('void')).toBe(hashSeed('void'));
    expect(hashSeed('void')).not.toBe(hashSeed('voId'));
  });
});
