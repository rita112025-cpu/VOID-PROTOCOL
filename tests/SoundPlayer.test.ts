import { describe, expect, it } from 'vitest';
import { createSoundPlayer } from '../src/audio/soundPlayer';
import type { SoundCue } from '../src/audio/soundCues';

interface FakeOscillator {
  pitch: number;
  stopAt: number;
  ended: boolean;
  gain: FakeGain | null;
  onended: (() => void) | null;
}
interface FakeGain {
  target: FakeGain | null;
  silentFrom: number;
}

/** Just enough of the Web Audio API to see which sounds are playing. */
function fakeAudio({ allowed = true } = {}) {
  const oscillators: FakeOscillator[] = [];
  const context = {
    currentTime: 0,
    state: 'suspended',
    destination: {},
    resumes: 0,
    allowed,
    resume() {
      context.resumes++;
      if (!context.allowed) return Promise.reject(new Error('not allowed'));
      context.state = 'running';
      return Promise.resolve();
    },
    createGain() {
      const node: FakeGain = { target: null, silentFrom: Infinity };
      return Object.assign(node, {
        gain: { value: 1, setValueAtTime: () => {}, linearRampToValueAtTime: (value: number, at: number) => void (value === 0 && (node.silentFrom = at)) },
        connect: (target: FakeGain) => void (node.target = target),
        disconnect: () => void (node.target = null),
      });
    },
    createOscillator() {
      const node: FakeOscillator = { pitch: 0, stopAt: Infinity, ended: false, gain: null, onended: null };
      oscillators.push(node);
      return Object.assign(node, {
        frequency: { setValueAtTime: (value: number) => void (node.pitch = value), exponentialRampToValueAtTime: () => {} },
        connect: (gain: FakeGain) => void (node.gain = gain),
        start: () => {},
        stop: (at: number) => void (node.stopAt = at),
      });
    },
  };
  const voiceOf = (oscillator: FakeOscillator): FakeGain => oscillator.gain!.target!;
  return {
    context,
    oscillators,
    create: () => context as unknown as AudioContext,
    /** Moves the clock and ends what is over by then. */
    advance(seconds: number) {
      context.currentTime += seconds;
      for (const oscillator of oscillators) {
        if (oscillator.ended || oscillator.stopAt > context.currentTime) continue;
        oscillator.ended = true;
        oscillator.onended?.();
      }
    },
    /** Sounds that are not over and have not been told to fade out. */
    sounding(): number {
      const voices = new Set(oscillators.filter((oscillator) => !oscillator.ended).map(voiceOf));
      return [...voices].filter((voice) => voice.silentFrom === Infinity).length;
    },
    connected: () => new Set(oscillators.map(voiceOf).filter((voice) => voice.target !== null)).size,
    pitches: () => oscillators.map((oscillator) => oscillator.pitch),
  };
}

describe('createSoundPlayer', () => {
  it('makes no audio and no sound before the first click or key press', () => {
    const audio = fakeAudio();
    let created = 0;
    const player = createSoundPlayer(() => (created++, audio.create()));
    player.play(['attack']);
    expect(created).toBe(0);
    player.unlock();
    player.unlock();
    expect(created).toBe(1);
    expect(audio.oscillators).toHaveLength(0);
    player.play(['attack']);
    expect(audio.sounding()).toBe(1);
  });

  it('stays silent while the browser refuses, tries again, and does not catch up', async () => {
    const audio = fakeAudio({ allowed: false });
    const player = createSoundPlayer(audio.create);
    player.unlock();
    await Promise.resolve();
    player.play(['attack']);
    expect(audio.oscillators).toHaveLength(0);
    audio.context.allowed = true;
    player.unlock();
    expect(audio.context.resumes).toBe(2);
    expect(audio.oscillators).toHaveLength(0);
    player.play(['attack']);
    expect(audio.sounding()).toBe(1);
  });

  it('never plays more than three, replacing the oldest', () => {
    const audio = fakeAudio();
    const player = createSoundPlayer(audio.create);
    player.unlock();
    for (let i = 0; i < 20; i++) {
      player.play(['kill', 'hurt', 'attack']);
      expect(audio.sounding()).toBe(3);
      audio.advance(0.005);
    }
    audio.advance(2);
    expect([audio.sounding(), audio.connected()]).toEqual([0, 0]);
  });

  it('replaces the least important of an earlier action first', () => {
    const audio = fakeAudio();
    const player = createSoundPlayer(audio.create);
    player.unlock();
    player.play(['kill', 'hurt', 'attack']);
    const attack = audio.oscillators[0]!;
    expect(attack.pitch).toBe(700);
    player.play(['countdown1']);
    expect(attack.gain!.target!.silentFrom).toBeLessThan(Infinity);
    expect(audio.sounding()).toBe(3);
  });

  it('muting stops what is playing at once, and nothing plays until it is undone', () => {
    const audio = fakeAudio();
    const player = createSoundPlayer(audio.create);
    player.unlock();
    player.play(['won']);
    player.setMuted(true);
    expect(audio.sounding()).toBe(0);
    audio.advance(0.02);
    expect(audio.connected()).toBe(0);
    const before = audio.oscillators.length;
    player.play(['attack']);
    expect(audio.oscillators).toHaveLength(before);
    player.setMuted(false);
    expect(audio.oscillators).toHaveLength(before);
    player.play(['attack']);
    expect(audio.sounding()).toBe(1);
  });

  it('every countdown step is higher than the one before', () => {
    const pitches = (['countdown4', 'countdown3', 'countdown2', 'countdown1'] as const satisfies readonly SoundCue[]).map((cue) => {
      const audio = fakeAudio();
      const player = createSoundPlayer(audio.create);
      player.unlock();
      player.play([cue]);
      return audio.pitches()[0]!;
    });
    expect(pitches).toEqual([...pitches].sort((a, b) => a - b));
    expect(new Set(pitches).size).toBe(4);
  });

  it('without audio support nothing throws and it is not asked for again', () => {
    let asked = 0;
    const player = createSoundPlayer(() => {
      asked++;
      throw new Error('AudioContext is not defined');
    });
    player.unlock();
    player.unlock();
    player.play(['attack']);
    player.setMuted(true);
    expect(asked).toBe(1);
  });
});
