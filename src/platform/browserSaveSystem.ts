import { createSaveSystem, type SaveSystem, type StorageLike } from '../systems/SaveSystem';

/** Storage stand-in used when the browser denies localStorage access (e.g. blocked site data). */
function unavailableStorage(reason: string): StorageLike {
  const fail = (): never => {
    throw new Error(`localStorage unavailable: ${reason}`);
  };
  return { getItem: fail, setItem: fail };
}

function resolveStorage(): StorageLike {
  try {
    return window.localStorage;
  } catch (error) {
    return unavailableStorage(error instanceof Error ? error.message : String(error));
  }
}

export function createBrowserSaveSystem(): SaveSystem {
  return createSaveSystem({ storage: resolveStorage(), now: () => Date.now() });
}
