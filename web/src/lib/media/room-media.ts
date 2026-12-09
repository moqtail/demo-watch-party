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
import type { MOQtailClient } from 'moqtail/client';
import { mediaNamespace } from '@/lib/party/ids';
import { store } from '@/store';
import {
  resetMedia,
  setDevice,
  setMediaError,
  setSpeaking,
  type DeviceState,
} from '@/store/mediaSlice';
import { resumeAudio, speakingDetector } from './audio';
import { MediaPublisher } from './publisher';
import { PeerReceiver } from './receiver';

/** A tile that unmounts and mounts straight back (StrictMode) keeps its receiver, ms. */
const DETACH_MS = 150;

interface Tile {
  canvas: HTMLCanvasElement;
  receiver: PeerReceiver;
  closeTimer: ReturnType<typeof setTimeout> | null;
}

/** A device error as the user should read it. */
function describeError(device: string, err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError')
    return `The browser blocked the ${device}. Allow it and try again.`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `No ${device} found.`;
  if (name === 'NotReadableError') return `The ${device} is in use by another app.`;
  return `Couldn't start the ${device}.`;
}

/**
 * Webcams and mics in the current room: ours through a MediaPublisher, everyone else's through a
 * PeerReceiver per participant tile. The party session starts and stops it with our membership
 * and passes on what each peer's `meta` says is on.
 */
class RoomMedia {
  #client: MOQtailClient | null = null;
  #room = '';
  #publisher: MediaPublisher | null = null;
  #tiles = new Map<string, Tile>();
  #peers = new Map<string, { cam: boolean; mic: boolean }>();
  #local: MediaStream | null = null;
  #listeners = new Set<() => void>();
  #cleanup: (() => void)[] = [];

  /** For useSyncExternalStore: our camera preview changes. */
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  getLocalStream = () => this.#local;

  /** We joined `room` as `userId`. */
  start(client: MOQtailClient, room: string, userId: string) {
    this.#client = client;
    this.#room = room;
    this.#publisher = new MediaPublisher(client, mediaNamespace(room, userId));
    // Peers' audio may only play after a user gesture
    const gesture = () => resumeAudio();
    document.addEventListener('pointerdown', gesture, true);
    document.addEventListener('keydown', gesture, true);
    let muted = store.getState().media.muted;
    const unsubscribe = store.subscribe(() => {
      const next = store.getState().media.muted;
      if (next === muted) return;
      muted = next;
      for (const [id, tile] of this.#tiles) tile.receiver.setMuted(!!muted[id]);
    });
    this.#cleanup = [
      () => document.removeEventListener('pointerdown', gesture, true),
      () => document.removeEventListener('keydown', gesture, true),
      unsubscribe,
    ];
  }

  /** We left the room: devices off, our tracks gone, nothing received. */
  async stop() {
    for (const fn of this.#cleanup) fn();
    this.#cleanup = [];
    for (const tile of this.#tiles.values()) this.#closeTile(tile);
    this.#tiles.clear();
    this.#peers.clear();
    this.#setLocal(null);
    const publisher = this.#publisher;
    this.#publisher = null;
    this.#client = null;
    store.dispatch(resetMedia());
    await publisher?.close();
  }

  async setCamera(on: boolean) {
    const publisher = this.#publisher;
    if (!publisher) return;
    if (!on) {
      publisher.stopCamera();
      this.#setLocal(null);
      this.#setDevice('cam', 'off');
      return;
    }
    this.#setDevice('cam', 'starting');
    resumeAudio();
    try {
      const stream = await publisher.startCamera();
      if (this.#publisher !== publisher) return;
      this.#setLocal(stream);
      this.#setDevice('cam', 'on');
    } catch (err) {
      console.warn('[media] camera', err);
      this.#setDevice('cam', 'off', describeError('camera', err));
    }
  }

  async setMic(on: boolean) {
    const publisher = this.#publisher;
    if (!publisher) return;
    if (!on) {
      publisher.stopMic();
      this.#setDevice('mic', 'off');
      return;
    }
    this.#setDevice('mic', 'starting');
    resumeAudio();
    const speaking = speakingDetector(s => store.dispatch(setSpeaking({ id: 'me', speaking: s })));
    try {
      await publisher.startMic(speaking);
      if (this.#publisher === publisher) this.#setDevice('mic', 'on');
    } catch (err) {
      console.warn('[media] mic', err);
      this.#setDevice('mic', 'off', describeError('microphone', err));
    }
  }

  /** What a peer's `meta` says it sends. */
  updatePeer(userId: string, devices: { cam: boolean; mic: boolean }) {
    this.#peers.set(userId, devices);
    this.#want(userId);
  }

  forgetPeer(userId: string) {
    this.#peers.delete(userId);
  }

  /** A participant tile shows `userId` on `canvas`; returns the function that detaches it. */
  attachTile(userId: string, canvas: HTMLCanvasElement, onFrame: () => void): () => void {
    const client = this.#client;
    if (!client) return () => {};
    let tile = this.#tiles.get(userId);
    if (tile && tile.canvas !== canvas) {
      this.#closeTile(tile);
      tile = undefined;
    }
    if (tile?.closeTimer) clearTimeout(tile.closeTimer);
    if (!tile) {
      const speaking = speakingDetector(s =>
        store.dispatch(setSpeaking({ id: userId, speaking: s })),
      );
      const receiver = new PeerReceiver(client, mediaNamespace(this.#room, userId), {
        onFrame: () => onFrame(),
        onLevel: speaking,
      });
      receiver.attachCanvas(canvas);
      receiver.setMuted(!!store.getState().media.muted[userId]);
      tile = { canvas, receiver, closeTimer: null };
      this.#tiles.set(userId, tile);
    }
    tile.closeTimer = null;
    this.#want(userId);
    const attached = tile;
    return () => {
      attached.closeTimer = setTimeout(() => {
        if (this.#tiles.get(userId) !== attached) return;
        this.#tiles.delete(userId);
        this.#closeTile(attached);
      }, DETACH_MS);
    };
  }

  #want(userId: string) {
    const devices = this.#peers.get(userId);
    this.#tiles.get(userId)?.receiver.want({ video: !!devices?.cam, audio: !!devices?.mic });
  }

  #closeTile(tile: Tile) {
    if (tile.closeTimer) clearTimeout(tile.closeTimer);
    tile.receiver.close();
  }

  #setDevice(kind: 'cam' | 'mic', state: DeviceState, error?: string) {
    store.dispatch(setDevice({ kind, state }));
    if (error !== undefined || state === 'on') store.dispatch(setMediaError(error ?? null));
  }

  #setLocal(stream: MediaStream | null) {
    this.#local = stream;
    for (const listener of this.#listeners) listener();
  }
}

export const roomMedia = new RoomMedia();
