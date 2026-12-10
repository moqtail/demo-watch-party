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

/** Every room and user lives under this namespace prefix on the relay. */
export const NS_ROOT = 'moqtail/watch-party';

/** A room's namespace prefix: every member publishes `<room ns>/<userId>`. */
export const roomNamespace = (room: string) => `${NS_ROOT}/${room}`;
export const userNamespace = (room: string, userId: string) => `${NS_ROOT}/${room}/${userId}`;

/** The track every member publishes its party messages on. */
export const PARTY_TRACK = 'party';

/**
 * Webcam and mic tracks live under their own prefix: the lobby subscribes to every track under
 * NS_ROOT, and shouldn't be sent everyone's media.
 */
export const MEDIA_ROOT = 'moqtail/watch-party-media';
export const mediaNamespace = (room: string, userId: string) => `${MEDIA_ROOT}/${room}/${userId}`;
export const VIDEO_TRACK = 'video';
export const AUDIO_TRACK = 'audio';

export const ROOM_MAX = 32;
export const NAME_MAX = 16;

const ROOM_RE = /^[a-z0-9-]{1,32}$/;
const USER_ID_RE = /^[0-9a-f]{8}$/;

export const isRoomName = (s: string) => ROOM_RE.test(s);
export const isUserId = (s: string) => USER_ID_RE.test(s);

/** A short random id for this tab: 8 hex characters. */
export function newUserId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), b =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

/** Words for a ready-made room name, as DOGtail does with birds. */
const ROOM_WORDS = [
  'popcorn',
  'matinee',
  'premiere',
  'encore',
  'cinema',
  'nachos',
  'couch',
  'reel',
  'trailer',
  'sequel',
];

/** A room name to start with, so trying it out takes one click: "popcorn-421". */
export function randomRoomName(): string {
  const word = ROOM_WORDS[Math.floor(Math.random() * ROOM_WORDS.length)];
  return `${word}-${100 + Math.floor(Math.random() * 900)}`;
}

/** What the user typed, as a room name: lower case, dashes for spaces, nothing else. */
export function toRoomSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, ROOM_MAX);
}

/** A display name: trimmed, single spaces, at most NAME_MAX characters. */
export function cleanName(input: string): string {
  return input.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
}
