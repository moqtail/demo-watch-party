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
 * The gate in front of the player's controls. Every control of the Video.js skin (buttons, the
 * time slider, clicks on the video, hotkeys) calls `play()`, `pause()` or sets `currentTime` on
 * `<moqtail-video>`, and our subclass asks `allowControl` first. In a room, the party session
 * decides: a synced follower's press becomes a request to the leader instead.
 */

export type ControlAction =
  { action: 'play' } | { action: 'pause' } | { action: 'seek'; position: number };

type Gate = (control: ControlAction) => boolean;

let gate: Gate | null = null;
let bypass = 0;

/** Installs the policy; null lets everything through. */
export function setControlGate(next: Gate | null) {
  gate = next;
}

/** Whether a control may act on the player. */
export function allowControl(control: ControlAction): boolean {
  return bypass > 0 || !gate || gate(control);
}

/** Runs `fn` past the gate: the app's own control of the player (sync, an accepted request). */
export function asApp<T>(fn: () => T): T {
  bypass++;
  try {
    return fn();
  } finally {
    bypass--;
  }
}
