/**
 * Copyright 2026 The MOQtail Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { AUDIO_SAMPLE_RATE } from './codecs';
import workletUrl from './pcm-worklet.js?url';

/** Above this RMS level, someone is speaking. */
const SPEAKING_LEVEL = 0.015;
/** Speaking stays on this long after the level drops, ms, so it doesn't flicker between words. */
const SPEAKING_HOLD_MS = 400;

let context: AudioContext | null = null;
let ready: Promise<AudioContext> | null = null;

/**
 * The page's one AudioContext, with the PCM worklets loaded: it captures our mic and plays
 * everyone else's. It starts suspended until a user gesture (`resumeAudio`).
 */
export function audioContext(): Promise<AudioContext> {
  ready ??= (async () => {
    context = new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE, latencyHint: 'interactive' });
    await context.audioWorklet.addModule(workletUrl);
    return context;
  })();
  return ready;
}

/** Lets the context play; browsers only allow it during a user gesture. */
export function resumeAudio() {
  if (context?.state === 'suspended') void context.resume().catch(() => {});
}

/** The RMS level of a block of samples. */
export function level(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / (samples.length || 1));
}

/** Turns a stream of levels into speaking / not speaking, calling `onChange` on each change. */
export function speakingDetector(onChange: (speaking: boolean) => void) {
  let speaking = false;
  let lastLoud = 0;
  return (rms: number) => {
    const now = performance.now();
    if (rms > SPEAKING_LEVEL) lastLoud = now;
    const next = now - lastLoud < SPEAKING_HOLD_MS;
    if (next !== speaking) {
      speaking = next;
      onChange(next);
    }
  };
}
