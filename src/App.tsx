import { useState } from 'react';
import { startRun } from './core/GameEngine';
import type { GameState } from './core/GameState';
import { GameScreen } from './components/GameScreen';
import { MainMenu, type MenuSaves } from './components/MainMenu';
import { createBrowserSaveSystem } from './platform/browserSaveSystem';
import { MapGenerationError } from './world/MapGenerator';

const saveSystem = createBrowserSaveSystem();

/** load() is read-only, so this is safe inside render-phase initializers. */
function readSaves(): MenuSaves {
  return { auto: saveSystem.load('auto'), manual: saveSystem.load('manual') };
}

export function App() {
  const [game, setGame] = useState<GameState | null>(null);
  /**
   * Changes every time a game is opened. GameScreen keeps its own state (the
   * reducer and the autosave baseline start from the state it was given), so a
   * new game, a loaded save or a restart must mount a fresh screen: this is its key.
   */
  const [runId, setRunId] = useState(0);
  const [saves, setSaves] = useState<MenuSaves>(readSaves);
  const [startError, setStartError] = useState<string | null>(null);

  const openGame = (state: GameState): void => {
    setGame(state);
    setRunId((id) => id + 1);
  };

  const startGame = (seed: string): void => {
    try {
      openGame(startRun(seed));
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
      initialState={game}
      saveSystem={saveSystem}
      onRestart={startGame}
      onExit={() => {
        setSaves(readSaves());
        setGame(null);
      }}
    />
  );
}
