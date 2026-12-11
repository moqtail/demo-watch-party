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
import type { MOQtailVideoElement } from 'moqtail/player/component';
import { asApp } from '@/lib/party/control';
import type { StateMsg } from '@/lib/party/messages';
import type { SyncConfig, SyncZone } from '@/store/syncSlice';

/** Speeding up needs at least this much buffered ahead, s, or it would stall. */
const MIN_BUFFER_FOR_SPEEDUP = 0.2;
/** After a skip, the seek and its rebuffering get this long before another skip, ms. */
const SKIP_COOLDOWN_MS = 1500;
/** The most a jump aims ahead of the leader, s, to make up for the time its seek takes. */
const MAX_SEEK_LEAD = 3;
/** Jumps, at most, to land in the deadzone after starting; then the 3-zone rule takes over. */
const MAX_ALIGN_SKIPS = 3;

/** Where the leader's playhead is at `now` (shared clock, ms), from its last `state`. */
export function expectedPosition(state: StateMsg, now: number): number {
  return state.position + (state.playing ? ((now - state.at) / 1000) * state.rate : 0);
}

/** Seconds buffered ahead of the playhead. */
export function bufferAhead(video: Pick<HTMLMediaElement, 'currentTime' | 'buffered'>): number {
  const t = video.currentTime;
  for (let i = 0; i < video.buffered.length; i++) {
    if (t >= video.buffered.start(i) && t <= video.buffered.end(i))
      return video.buffered.end(i) - t;
  }
  return 0;
}

export interface SyncStep {
  zone: SyncZone;
  /** Our position minus the leader's, s: positive when ahead. */
  drift: number;
  rate: number;
}

/**
 * The old app's 3-zone rule. Stay within the deadzone; past the skip threshold (or any drift
 * while paused, which pacing can't fix), jump; in between, pace: slower when ahead, faster when
 * behind if enough is buffered. Rates are relative to the leader's.
 */
export function syncZone(
  drift: number,
  leader: { playing: boolean; rate: number },
  buffered: number,
  config: SyncConfig,
): SyncStep {
  const abs = Math.abs(drift);
  if (abs > config.skipThreshold || (!leader.playing && abs > config.deadzone))
    return { zone: 'skip', drift, rate: leader.rate };
  if (abs <= config.deadzone) return { zone: 'stay', drift, rate: leader.rate };
  const factor =
    drift > 0
      ? 1 - config.pacingRate
      : buffered >= MIN_BUFFER_FOR_SPEEDUP
        ? 1 + config.pacingRate
        : 1;
  return { zone: 'pace', drift, rate: leader.rate * factor };
}

/**
 * Holds a follower's video to the leader's `state`: play or pause, rate, and jumps.
 *
 * Two additions to the old app's rule, both about jumps. A seek takes time (on a fresh load, over
 * a second), and the leader plays on meanwhile, so a jump aims ahead by what the last one fell
 * short. And after starting (a join, a new channel, Re-Sync), drift in the pace zone jumps too
 * until a step lands in the deadzone: pacing off a fresh load's second of drift takes ten.
 */
export class FollowerSync {
  #lastSkip = 0;
  /** Seconds a jump aims ahead of the leader. */
  #lead = 0;
  /** The next step measures where the last jump landed. */
  #measureLead = false;
  #aligned = false;
  #alignSkips = 0;

  /**
   * One sync step at `now` (shared clock, ms). Returns what it did, or null while the video is
   * busy seeking or just jumped.
   */
  step(video: MOQtailVideoElement, state: StateMsg, now: number, config: SyncConfig) {
    if (state.playing && video.paused) asApp(() => video.play()).catch(() => {});
    else if (!state.playing && !video.paused) asApp(() => video.pause());

    if (video.seeking || Date.now() - this.#lastSkip < SKIP_COOLDOWN_MS) return null;
    let expected = expectedPosition(state, now);
    if (Number.isFinite(video.duration)) expected = Math.min(expected, video.duration);
    const drift = video.currentTime - expected;
    if (this.#measureLead && state.playing)
      this.#lead = Math.min(MAX_SEEK_LEAD, Math.max(0, this.#lead - drift));
    this.#measureLead = false;

    let step = syncZone(drift, state, bufferAhead(video), config);
    if (step.zone === 'stay') this.#aligned = true;
    else if (!this.#aligned && step.zone === 'pace') {
      if (++this.#alignSkips <= MAX_ALIGN_SKIPS) step = { ...step, zone: 'skip', rate: state.rate };
      else this.#aligned = true;
    }
    if (step.zone === 'skip') {
      this.#lastSkip = Date.now();
      this.#measureLead = state.playing;
      const target = expected + (state.playing ? this.#lead * state.rate : 0);
      asApp(() => (video.currentTime = target));
    }
    if (Math.abs(video.playbackRate - step.rate) > 0.001) video.playbackRate = step.rate;
    return step;
  }

  /** Back to normal playback, for a follower that stops syncing; the next step starts afresh. */
  release(video: MOQtailVideoElement | null) {
    this.#lastSkip = 0;
    this.#measureLead = false;
    this.#aligned = false;
    this.#alignSkips = 0;
    if (video && video.playbackRate !== 1) video.playbackRate = 1;
  }
}
