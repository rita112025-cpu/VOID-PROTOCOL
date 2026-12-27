import { MAX_SOUNDS, type SoundCue } from './soundCues';

/** One tone of a sound; its pitch glides from `from` to `to`. Times are in seconds. */
interface Note {
  wave: OscillatorType;
  from: number;
  to: number;
  at: number;
  length: number;
  volume: number;
}

const note = (wave: OscillatorType, from: number, to: number, at: number, length: number, volume: number): Note => ({ wave, from, to, at, length, volume });
const beep = (pitch: number): Note[] => [note('square', pitch, pitch, 0, 0.09, 0.3)];

/** Every sound is synthesised from these; there are no audio files. */
const SOUNDS: Readonly<Record<SoundCue, readonly Note[]>> = {
  attack: [note('triangle', 700, 220, 0, 0.09, 0.7)],
  hurt: [note('sawtooth', 220, 90, 0, 0.18, 0.5)],
  kill: [note('square', 440, 110, 0, 0.12, 0.35), note('triangle', 160, 60, 0.1, 0.2, 0.7)],
  levelUp: [note('triangle', 523, 523, 0, 0.1, 0.6), note('triangle', 659, 659, 0.1, 0.1, 0.6), note('triangle', 784, 784, 0.2, 0.22, 0.6)],
  bossLock: [note('square', 330, 330, 0, 0.08, 0.3), note('square', 330, 330, 0.13, 0.08, 0.3)],
  countdown4: beep(440),
  countdown3: beep(554),
  countdown2: beep(698),
  countdown1: beep(880),
  blast: [note('sawtooth', 130, 35, 0, 0.5, 0.6), note('triangle', 80, 30, 0, 0.6, 0.4)],
  oxygenLow: [note('sine', 880, 880, 0, 0.12, 0.6), note('sine', 660, 660, 0.16, 0.2, 0.6)],
  suffocating: [note('sine', 660, 660, 0, 0.12, 0.6), note('sine', 494, 494, 0.16, 0.12, 0.6), note('sine', 370, 370, 0.32, 0.3, 0.6)],
  won: [
    note('triangle', 523, 523, 0, 0.14, 0.6),
    note('triangle', 659, 659, 0.14, 0.14, 0.6),
    note('triangle', 784, 784, 0.28, 0.14, 0.6),
    note('triangle', 1047, 1047, 0.42, 0.5, 0.6),
  ],
  lost: [note('triangle', 392, 392, 0, 0.2, 0.6), note('triangle', 311, 311, 0.2, 0.2, 0.6), note('triangle', 233, 175, 0.4, 0.6, 0.6)],
};

/** Low enough that MAX_SOUNDS sounds together stay well below clipping. */
const MASTER_VOLUME = 0.2;
/** Notes start and end over this time, and a replaced sound fades over it: a hard edge clicks. */
const EDGE = 0.01;

interface Voice {
  gain: GainNode;
  oscillators: OscillatorNode[];
}

export interface SoundPlayer {
  /** Call from a click or key press: browsers allow no sound before one. */
  unlock(): void;
  /** Muting also silences what is sounding. */
  setMuted(muted: boolean): void;
  /** Plays the cues, the most important first. Dropped, not queued, while muted or locked. */
  play(cues: readonly SoundCue[]): void;
}

/** A player that never throws: without working audio the game is simply silent. */
export function createSoundPlayer(createContext: () => AudioContext): SoundPlayer {
  let audio: { context: AudioContext; master: GainNode } | null = null;
  let unsupported = false;
  let muted = false;
  /** Oldest first. */
  let voices: Voice[] = [];

  const silence = (context: AudioContext, voice: Voice): void => {
    voices = voices.filter((other) => other !== voice);
    const end = context.currentTime + EDGE;
    voice.gain.gain.setValueAtTime(1, context.currentTime);
    voice.gain.gain.linearRampToValueAtTime(0, end);
    for (const oscillator of voice.oscillators) oscillator.stop(end);
  };

  const start = (context: AudioContext, master: GainNode, cue: SoundCue): void => {
    while (voices.length >= MAX_SOUNDS) silence(context, voices[0]!);
    const gain = context.createGain();
    gain.connect(master);
    const voice: Voice = { gain, oscillators: [] };
    let sounding = 0;
    for (const { wave, from, to, at, length, volume } of SOUNDS[cue]) {
      const begin = context.currentTime + at;
      const oscillator = context.createOscillator();
      oscillator.type = wave;
      oscillator.frequency.setValueAtTime(from, begin);
      oscillator.frequency.exponentialRampToValueAtTime(to, begin + length);
      const envelope = context.createGain();
      envelope.gain.setValueAtTime(0, begin);
      envelope.gain.linearRampToValueAtTime(volume, begin + EDGE);
      envelope.gain.linearRampToValueAtTime(0, begin + length);
      oscillator.connect(envelope);
      envelope.connect(gain);
      sounding++;
      oscillator.onended = () => {
        if (--sounding > 0) return;
        gain.disconnect();
        voices = voices.filter((other) => other !== voice);
      };
      oscillator.start(begin);
      oscillator.stop(begin + length);
      voice.oscillators.push(oscillator);
    }
    voices.push(voice);
  };

  return {
    unlock() {
      if (unsupported) return;
      try {
        if (audio === null) {
          const context = createContext();
          const master = context.createGain();
          master.gain.value = MASTER_VOLUME;
          master.connect(context.destination);
          audio = { context, master };
        }
        // A refusal is not final: the next click or key press tries again.
        if (audio.context.state !== 'running') audio.context.resume().catch(() => undefined);
      } catch {
        unsupported = true;
      }
    },

    setMuted(next) {
      muted = next;
      if (muted && audio !== null) for (const voice of voices) silence(audio.context, voice);
    },

    play(cues) {
      if (muted || audio === null || audio.context.state !== 'running') return;
      // The least important starts first, so it is also the first to be replaced.
      for (const cue of cues.slice(0, MAX_SOUNDS).reverse()) start(audio.context, audio.master, cue);
    },
  };
}
