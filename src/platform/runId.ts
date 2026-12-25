/** A fresh random id for a run (128 bits, hex). Only for bookkeeping: game logic never sees it. */
export function newRunId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
