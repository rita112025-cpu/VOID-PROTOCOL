import { createSettingsStore, type SettingsStore } from '../systems/SettingsStore';
import { resolveStorage } from './browserSaveSystem';

export function createBrowserSettingsStore(): SettingsStore {
  return createSettingsStore(resolveStorage());
}
