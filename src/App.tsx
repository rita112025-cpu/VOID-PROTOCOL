import { useState } from 'react';
import { startRun } from './core/GameEngine';
import type { GameState } from './core/GameState';
import { GameScreen } from './components/GameScreen';
import { MainMenu, type MenuSaves } from './components/MainMenu';
import { createBrowserProgressStore } from './platform/browserProgressStore';
import { createBrowserSaveSystem } from './platform/browserSaveSystem';
import { randomSeed } from './platform/randomSeed';
import { newRunId } from './platform/runId';
import type { RunInfo } from './systems/SaveSystem';
import { MapGenerationError } from './world/MapGenerator';

const saveSystem = createBrowserSaveSystem();
const progressStore = createBrowserProgressStore();

/** load() is read-only, so this is safe inside render-phase initializers. */
function readSaves(): MenuSaves {
  return { auto: saveSystem.load('auto'), manual: saveSystem.load('manual') };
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
  const [startError, setStartError] = useState<string | null>(null);

  const openGame = (state: GameState, run: RunInfo | undefined): void => {
    setGame({ state, run });
    setRunId((id) => id + 1);
  };

  const startGame = (seed: string): void => {
    try {
      openGame(startRun(seed), { id: newRunId() });
      setStartError(null);
    } catch (error) {
      if (!(error instanceof MapGenerationError)) throw error;
      setStartError(`Seed「${seed}」無法生成地圖，請換一個 Seed。`);
    }
  };

  if (!game) {
    return <MainMenu saves={saves} startError={startError} onStart={startGame} onContinue={openGame} />;
  }
  return (
    <GameScreen
      key={runId}
      initialState={game.state}
      run={game.run}
      saveSystem={saveSystem}
      progressStore={progressStore}
      onRestart={startGame}
      onNewGame={() => startGame(randomSeed())}
      onExit={() => {
        setSaves(readSaves());
        setGame(null);
      }}
    />
  );
}
