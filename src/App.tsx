import { useCallback, useEffect, useMemo, useState } from 'react';
import { createSoundPlayer } from './audio/soundPlayer';
import { startRun } from './core/GameEngine';
import type { GameState } from './core/GameState';
import { GameScreen } from './components/GameScreen';
import { MainMenu, type MenuSaves } from './components/MainMenu';
import { ProgressScreen } from './components/ProgressScreen';
import { isSetupUnlocked, setupOf, unlockedOf } from './components/setupView';
import type { TutorialSwitch } from './components/tutorialSwitch';
import { STANDARD_SETUP, type RunSetup } from './data/runSetup';
import { createBrowserProgressStore } from './platform/browserProgressStore';
import { createBrowserSaveSystem } from './platform/browserSaveSystem';
import { createBrowserSettingsStore } from './platform/browserSettingsStore';
import { createBrowserTutorialStore } from './platform/browserTutorialStore';
import { randomSeed } from './platform/randomSeed';
import { newRunId } from './platform/runId';
import type { ProgressLoad } from './systems/ProgressStore';
import { applyRunSetup } from './systems/RunSetup';
import type { RunInfo } from './systems/SaveSystem';
import { afterRunEnded, defaultTutorial, type Tutorial } from './systems/TutorialStore';
import { MapGenerationError } from './world/MapGenerator';

const saveSystem = createBrowserSaveSystem();
const progressStore = createBrowserProgressStore();
const settingsStore = createBrowserSettingsStore();
const tutorialStore = createBrowserTutorialStore();
const soundPlayer = createSoundPlayer(() => new AudioContext());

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

/** A new run with this setup, and what every save of it carries. Null seed for a random one; null when no map could be generated. */
export function newRun(seed: string | null, setup: Readonly<RunSetup>, id: string): { state: GameState; run: RunInfo } | null {
  const state = seed === null ? startRandomRun() : tryStartRun(seed);
  return state === null ? null : { state: applyRunSetup(state, setup), run: { id, setup: { ...setup } } };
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
  /** Offered first in the menu; forgotten when the page is reloaded. */
  const [lastSetup, setLastSetup] = useState<Readonly<RunSetup>>(STANDARD_SETUP);
  const [muted, setMuted] = useState(() => settingsStore.load().muted);

  useEffect(() => soundPlayer.setMuted(muted), [muted]);
  useEffect(() => {
    // Kept for good: a browser may pause the audio again, for example on a phone.
    window.addEventListener('click', soundPlayer.unlock, true);
    window.addEventListener('keydown', soundPlayer.unlock, true);
    return () => {
      window.removeEventListener('click', soundPlayer.unlock, true);
      window.removeEventListener('keydown', soundPlayer.unlock, true);
    };
  }, []);

  const sound = useMemo(
    () => ({
      muted,
      onToggle: (): void => {
        setMuted(!muted);
        settingsStore.save({ muted: !muted });
      },
    }),
    [muted],
  );

  const [tutorial, setTutorial] = useState<Tutorial>(() => tutorialStore.load() ?? defaultTutorial(progress.kind === 'ok' ? progress.runs.length : 0));
  /** Kept for this page even when it cannot be stored. */
  const updateTutorial = useCallback(
    (next: Tutorial): void => {
      if (next.helpSeen === tutorial.helpSeen && next.hints === tutorial.hints) return;
      setTutorial(next);
      tutorialStore.save(next);
    },
    [tutorial],
  );
  const tutorialSwitch = useMemo<TutorialSwitch>(
    () => ({
      helpSeen: tutorial.helpSeen,
      hintsOn: tutorial.hints !== 'off',
      onHelpSeen: () => updateTutorial({ ...tutorial, helpSeen: true }),
      onHintsChange: (on) => updateTutorial({ ...tutorial, hints: on ? 'on' : 'off' }),
      onRunEnded: () => updateTutorial(afterRunEnded(tutorial)),
    }),
    [tutorial, updateTutorial],
  );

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
  const startGame = (seed: string | null, setup: Readonly<RunSetup>): void => {
    const started = newRun(seed, setup, newRunId());
    if (started !== null) {
      openGame(started.state, started.run);
      setLastSetup(setup);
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
    const unlocked = unlockedOf(progress);
    return (
      <MainMenu
        saves={saves}
        progress={progress}
        startError={startError}
        initialSetup={isSetupUnlocked(lastSetup, unlocked) ? lastSetup : STANDARD_SETUP}
        onStart={(seed, setup) => {
          if (isSetupUnlocked(setup, unlocked)) startGame(seed, setup);
          else setStartError('選擇的難度或能力尚未解鎖。');
        }}
        onContinue={openGame}
        onOpenProgress={() => leaveGame(true)}
        sound={sound}
        tutorial={tutorialSwitch}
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
      sound={sound}
      onSound={soundPlayer.play}
      tutorial={tutorialSwitch}
      onRestart={(seed) => startGame(seed, setupOf(game.run))}
      onNewGame={() => startGame(null, setupOf(game.run))}
      onHistory={() => leaveGame(true)}
      onExit={() => leaveGame(false)}
    />
  );
}
