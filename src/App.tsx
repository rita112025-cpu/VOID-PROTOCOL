import { useState } from 'react';
import { startRun } from './core/GameEngine';
import type { GameState } from './core/GameState';
import { GameScreen } from './components/GameScreen';
import { MainMenu, type MenuSaves } from './components/MainMenu';
import { ProgressScreen } from './components/ProgressScreen';
import { createBrowserProgressStore } from './platform/browserProgressStore';
import { createBrowserSaveSystem } from './platform/browserSaveSystem';
import { randomSeed } from './platform/randomSeed';
import { newRunId } from './platform/runId';
import type { ProgressLoad } from './systems/ProgressStore';
import type { RunInfo } from './systems/SaveSystem';
import { MapGenerationError } from './world/MapGenerator';

const saveSystem = createBrowserSaveSystem();
const progressStore = createBrowserProgressStore();

/** load() is read-only, so this is safe inside render-phase initializers. */
function readSaves(): MenuSaves {
  return { auto: saveSystem.load('auto'), manual: saveSystem.load('manual') };
}

/** The new run, or null when no map could be generated for this seed. */
function tryStartRun(seed: string): GameState | null {
  try {
    return startRun(seed);
  } catch (error) {
    if (!(error instanceof MapGenerationError)) throw error;
    return null;
  }
}

const RANDOM_START_ATTEMPTS = 5;

/** A run with a random seed; draws another one when a seed has no map, and gives up (null) after a few. */
export function startRandomRun(nextSeed: () => string = randomSeed, start: (seed: string) => GameState | null = tryStartRun): GameState | null {
  for (let attempt = 0; attempt < RANDOM_START_ATTEMPTS; attempt++) {
    const state = start(nextSeed());
    if (state !== null) return state;
  }
  return null;
}

export function App() {
  /** `run` is undefined for a save from before runs had an id; such a run is never recorded. */
  const [game, setGame] = useState<{ state: GameState; run: RunInfo | undefined } | null>(null);
  /**
   * Changes every time a game is opened. GameScreen keeps its own state (the
   * reducer and the autosave baseline start from the state it was given), so a
   * new game, a loaded save or a restart must mount a fresh screen: this is its key.
   */
  const [runId, setRunId] = useState(0);
  const [saves, setSaves] = useState<MenuSaves>(readSaves);
  const [progress, setProgress] = useState<ProgressLoad>(() => progressStore.load());
  /** Which screen shows when no game is open. */
  const [showProgress, setShowProgress] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const openGame = (state: GameState, run: RunInfo | undefined): void => {
    setGame({ state, run });
    setRunId((id) => id + 1);
  };

  /** Closes any open game and shows the menu or the records, both read afresh. */
  const leaveGame = (toProgress: boolean): void => {
    setSaves(readSaves());
    setProgress(progressStore.load());
    setShowProgress(toProgress);
    setStartError(null);
    setGame(null);
  };

  /** Null starts a run with a random seed. */
  const startGame = (seed: string | null): void => {
    const state = seed === null ? startRandomRun() : tryStartRun(seed);
    if (state !== null) {
      openGame(state, { id: newRunId() });
      setStartError(null);
      return;
    }
    if (seed === null) leaveGame(false);
    setStartError(seed === null ? '連續幾個隨機 Seed 都無法生成地圖，請再試一次。' : `Seed「${seed}」無法生成地圖，請換一個 Seed。`);
  };

  if (!game && showProgress) {
    return (
      <ProgressScreen
        progress={progress}
        auto={saves.auto}
        startError={startError}
        onReplay={startGame}
        onClear={() => {
          const result = progressStore.clear();
          setProgress(progressStore.load());
          return result;
        }}
        onBack={() => leaveGame(false)}
      />
    );
  }
  if (!game) {
    return (
      <MainMenu
        saves={saves}
        progress={progress}
        startError={startError}
        onStart={startGame}
        onContinue={openGame}
        onOpenProgress={() => leaveGame(true)}
      />
    );
  }
  return (
    <GameScreen
      key={runId}
      initialState={game.state}
      run={game.run}
      saveSystem={saveSystem}
      progressStore={progressStore}
      onRestart={startGame}
      onNewGame={() => startGame(null)}
      onHistory={() => leaveGame(true)}
      onExit={() => leaveGame(false)}
    />
  );
}
