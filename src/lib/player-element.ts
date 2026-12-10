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

/** The page's one `<moqtail-video>`, for code outside React (the party session's sync). */
let element: MOQtailVideoElement | null = null;
const listeners = new Set<(video: MOQtailVideoElement | null) => void>();

export const setPlayerElement = (video: MOQtailVideoElement | null) => {
  element = video;
  for (const listener of listeners) listener(video);
};
export const getPlayerElement = () => element;

/** Calls `listener` when the element mounts or goes; returns a function that stops. */
export function onPlayerElement(listener: (video: MOQtailVideoElement | null) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
