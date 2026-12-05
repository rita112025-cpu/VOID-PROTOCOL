/** Fixed seeds "1".."100" shared by map and engine tests, so failures are reproducible by label. */
export const SPEC_SEEDS: readonly string[] = Array.from({ length: 100 }, (_, i) => String(i + 1));

/** Wider fixed sweep used to measure that generation never fails. */
export const STRESS_SEEDS: readonly string[] = Array.from({ length: 1000 }, (_, i) => `stress-${i + 1}`);
