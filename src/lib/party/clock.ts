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

/**
 * A clock every member shares, for `joinedAt` and the leader's `state.at` (DOGtail's `syncClock()`).
 * It reads Akamai's time server five times at start, then once a minute, and keeps the offset of
 * the read with the shortest round trip. Offline, it falls back to this device's clock.
 */

const TIME_URL = 'https://time.akamai.com/?iso&ms';

interface Sample {
  offset: number;
  rtt: number;
}

export function clockSample(t1: number, t2: number, t3: number, t4: number): Sample {
  return { offset: (t2 - t1 + (t3 - t4)) / 2, rtt: t4 - t1 - (t3 - t2) };
}

export class ClockSync {
  #samples: Sample[] = [];

  add(s: Sample) {
    if (!Number.isFinite(s.offset) || !(s.rtt >= 0)) return;
    this.#samples.push(s);
    if (this.#samples.length > 50) this.#samples.shift();
  }

  /** Reference minus ours, in ms; undefined before the first sample. */
  get offset(): number | undefined {
    let best: Sample | undefined;
    for (const s of this.#samples) if (!best || s.rtt < best.rtt) best = s;
    return best?.offset;
  }
}

const clock = new ClockSync();
let started = false;

/** Starts reading the time server; later calls do nothing. */
export function startClock() {
  if (started) return;
  started = true;
  const read = async () => {
    try {
      const t1 = Date.now();
      const res = await fetch(TIME_URL, { cache: 'no-store' });
      const server = Date.parse(await res.text());
      clock.add(clockSample(t1, server, server, Date.now())); // a bad reply parses to NaN
    } catch {
      // Offline or blocked: keep what we have
    }
  };
  void (async () => {
    for (let i = 0; i < 5; i++) await read();
  })();
  setInterval(read, 60_000);
}

/** The shared clock, in ms since the epoch. */
export const sharedNow = () => Date.now() + (clock.offset ?? 0);

/** Whether at least one time server read has come back. */
export const clockSynced = () => clock.offset !== undefined;
