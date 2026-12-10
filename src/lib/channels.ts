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

/** A channel already published on the relay, each with a `catalog` track. */
export interface Channel {
  id: string;
  namespace: string;
  label: string;
  /** For the badge only: playback logic reads `video.streamType` instead. */
  kind: 'live' | 'vod';
}

const live = (n: number): Channel => {
  const nn = n.toString().padStart(2, '0');
  return { id: `ch${nn}`, namespace: `moqtail/ch${nn}`, label: `Channel ${nn}`, kind: 'live' };
};

export const CHANNELS: readonly Channel[] = [
  ...[0, 1, 2, 3, 4, 5, 6, 7].map(live),
  { id: 'ch07_vod', namespace: 'moqtail/ch07_vod', label: 'Channel 07 (VOD)', kind: 'vod' },
];

export const DEFAULT_CHANNEL_ID = 'ch07_vod';

export function channelById(id: string | null | undefined): Channel | undefined {
  return CHANNELS.find(c => c.id === id);
}
