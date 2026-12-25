/** Only picks the default seed; everything after that is driven by RandomGenerator. */
export function randomSeed(): string {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return value.toString(36).toUpperCase().padStart(6, '0');
}
