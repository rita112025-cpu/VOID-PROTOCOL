import { createProgressStore, type ProgressStore } from '../systems/ProgressStore';
import { resolveStorage } from './browserSaveSystem';

export function createBrowserProgressStore(): ProgressStore {
  return createProgressStore({ storage: resolveStorage(), now: () => Date.now() });
}
