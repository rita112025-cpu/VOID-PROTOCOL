import { createTutorialStore, type TutorialStore } from '../systems/TutorialStore';
import { resolveStorage } from './browserSaveSystem';

export function createBrowserTutorialStore(): TutorialStore {
  return createTutorialStore(resolveStorage());
}
