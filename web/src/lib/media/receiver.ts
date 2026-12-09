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
import {
  FullTrackName,
  GroupOrder,
  LocationFilter,
  LocationFilterType,
  LOCProperties,
  LOCProperty,
  RequestError,
  Tuple,
  type MoqtObject,
} from 'moqtail/model';
import { AUDIO_TRACK, VIDEO_TRACK } from '@/lib/party/ids';
import { audioContext, level } from './audio';
import type { DecoderIn, DecoderOut } from './decoder.worker';

/** A peer may turn a device on just before its namespace reaches the relay: ask again this often. */
const SUBSCRIBE_RETRY_MS = [1000, 2000, 4000];

type Kind = 'video' | 'audio';

interface Subscription {
  /** Set once SUBSCRIBE_OK arrived. */
  requestId: bigint | null;
  cancelled: boolean;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** What the decoder needs from a LOC object: the payload, and for video the key flag and config. */
function toDecoder(kind: Kind, obj: MoqtObject): [DecoderIn, Transferable[]] | null {
  if (!obj.payload) return null;
  const data = obj.payload.slice().buffer;
  const props = obj.properties ? LOCProperties.fromKeyValuePairs(obj.properties) : [];
  const ts = props.find(LOCProperty.isTimestamp);
  const timestamp = ts ? Number(ts.timestamp) : 0;
  if (kind === 'audio') return [{ type: 'audio', data, timestamp }, [data]];
  const key = props.some(p => LOCProperty.isVideoFrameMarking(p) && p.independent);
  const config = props.find(LOCProperty.isVideoConfig)?.config.slice().buffer;
  return [
    { type: 'video', data, key, timestamp, ...(config && { config }) },
    config ? [data, config] : [data],
  ];
}

/**
 * Everything we receive from one peer: their webcam on a canvas, their mic through the page's
 * AudioContext. Subscribes to each track while it's wanted (their `meta` says it's on, and for
 * video, a tile shows it).
 */
export class PeerReceiver {
  readonly #client: MOQtailClient;
  readonly #namespace: string;
  readonly #worker: Worker;
  #subs: Record<Kind, Subscription | null> = { video: null, audio: null };
  #gain: GainNode | null = null;
  #player: AudioWorkletNode | null = null;
  #muted = false;
  #closed = false;

  constructor(
    client: MOQtailClient,
    namespace: string,
    private readonly events: { onFrame(): void; onLevel(rms: number): void },
  ) {
    this.#client = client;
    this.#namespace = namespace;
    this.#worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type: 'module' });
    this.#worker.onmessage = (event: MessageEvent<DecoderOut>) => this.#onDecoded(event.data);
  }

  /** The tile's canvas; it can be handed over once. */
  attachCanvas(canvas: HTMLCanvasElement) {
    const offscreen = canvas.transferControlToOffscreen();
    this.#post({ type: 'canvas', canvas: offscreen }, [offscreen]);
  }

  /** Subscribes to or drops each track. */
  want(kinds: { video: boolean; audio: boolean }) {
    for (const kind of ['video', 'audio'] as const) {
      if (kinds[kind] && !this.#subs[kind]) void this.#subscribe(kind);
      else if (!kinds[kind] && this.#subs[kind]) this.#unsubscribe(kind);
    }
  }

  setMuted(muted: boolean) {
    this.#muted = muted;
    if (this.#gain) this.#gain.gain.value = muted ? 0 : 1;
  }

  close() {
    this.#closed = true;
    this.#unsubscribe('video');
    this.#unsubscribe('audio');
    this.#worker.terminate();
    this.#player?.disconnect();
    this.#gain?.disconnect();
    this.events.onLevel(0);
  }

  #post(msg: DecoderIn, transfer: Transferable[] = []) {
    if (!this.#closed) this.#worker.postMessage(msg, transfer);
  }

  async #subscribe(kind: Kind) {
    const sub: Subscription = { requestId: null, cancelled: false };
    this.#subs[kind] = sub;
    const fullTrackName = FullTrackName.tryNew(
      Tuple.fromUtf8Path(this.#namespace),
      kind === 'video' ? VIDEO_TRACK : AUDIO_TRACK,
    );
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await this.#client.subscribe({
          fullTrackName,
          priority: kind === 'audio' ? 0 : 1,
          groupOrder: GroupOrder.Original,
          forward: true,
          locationFilter: new LocationFilter(LocationFilterType.NextObject),
        });
      } catch (err) {
        console.warn(`[media] subscribe to ${this.#namespace}/${kind} failed`, err);
        break;
      }
      if (sub.cancelled) {
        if (!(res instanceof RequestError))
          void this.#client.unsubscribe(res.requestId).catch(() => {});
        return;
      }
      if (!(res instanceof RequestError)) {
        sub.requestId = res.requestId;
        void this.#read(kind, sub, res.stream);
        return;
      }
      const retry = SUBSCRIBE_RETRY_MS[attempt];
      if (retry === undefined) {
        console.warn(`[media] no ${kind} from ${this.#namespace}: ${res.reasonPhrase?.phrase}`);
        break;
      }
      await sleep(retry);
      if (sub.cancelled) return;
    }
    if (this.#subs[kind] === sub) this.#subs[kind] = null;
  }

  async #read(kind: Kind, sub: Subscription, stream: ReadableStream<MoqtObject>) {
    const reader = stream.getReader();
    try {
      while (!sub.cancelled) {
        const { done, value } = await reader.read();
        if (done) break;
        const msg = toDecoder(kind, value);
        if (msg) this.#post(...msg);
      }
    } catch {
      // The subscription or the session ended
    } finally {
      reader.releaseLock();
      if (this.#subs[kind] === sub) this.#subs[kind] = null;
    }
  }

  #unsubscribe(kind: Kind) {
    const sub = this.#subs[kind];
    if (!sub) return;
    sub.cancelled = true;
    this.#subs[kind] = null;
    if (sub.requestId !== null) void this.#client.unsubscribe(sub.requestId).catch(() => {});
    if (kind === 'video') this.#post({ type: 'reset' });
    else this.events.onLevel(0);
  }

  #onDecoded(msg: DecoderOut) {
    if (msg.type === 'frame') return this.events.onFrame();
    this.events.onLevel(level(msg.samples));
    if (this.#player) this.#player.port.postMessage(msg.samples, [msg.samples.buffer]);
    else void this.#startPlayer();
  }

  async #startPlayer() {
    if (this.#player || this.#closed) return;
    const ctx = await audioContext();
    if (this.#player || this.#closed) return;
    this.#gain = new GainNode(ctx, { gain: this.#muted ? 0 : 1 });
    this.#player = new AudioWorkletNode(ctx, 'pcm-player');
    this.#player.connect(this.#gain).connect(ctx.destination);
  }
}
