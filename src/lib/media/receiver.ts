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
  locationFilter,
  LocationFilterType,
  LOCProperties,
  LOCProperty,
  isRequestError,
  Tuple,
  type MoqtObject,
} from 'moqtail/model';
import { AUDIO_TRACK, VIDEO_TRACK } from '@/lib/party/ids';
import { audioContext, level } from './audio';
import type { DecoderIn, DecoderOut } from './decoder.worker';

/** How often each wanted track is checked, ms. */
const CHECK_MS = 1000;
/**
 * A wanted track that gave nothing for this long is subscribed again, ms: no picture (video) or
 * no object (audio). A camera and a mic send all the time, and a keyframe comes every 2 s.
 */
const STALL_MS = 5000;
/** Waits before subscribing again after a failure, doubling up to the last, ms. */
const RETRY_MS = { first: 1000, max: 15_000 };

const KINDS = ['video', 'audio'] as const;
type Kind = (typeof KINDS)[number];

interface Subscription {
  /** Set once SUBSCRIBE_OK arrived. */
  requestId: bigint | null;
  cancelled: boolean;
  /** When it last made progress (asked for, a picture, an object), performance.now() ms. */
  progressAt: number;
  /** Video: the decoder drew a picture from it. */
  pictured: boolean;
}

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
 * video, a tile shows it), and keeps it that way: a subscription that fails, ends, or gives
 * nothing for STALL_MS is asked for again, as turning the device off and on would.
 */
export class PeerReceiver {
  readonly #client: MOQtailClient;
  readonly #namespace: string;
  readonly #worker: Worker;
  #subs: Record<Kind, Subscription | null> = { video: null, audio: null };
  #wanted: Record<Kind, boolean> = { video: false, audio: false };
  #failures: Record<Kind, number> = { video: 0, audio: 0 };
  #retryAt: Record<Kind, number> = { video: 0, audio: 0 };
  #check: ReturnType<typeof setInterval>;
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
    this.#check = setInterval(() => this.#keepUp(), CHECK_MS);
  }

  /** The tile's canvas; it can be handed over once. */
  attachCanvas(canvas: HTMLCanvasElement) {
    const offscreen = canvas.transferControlToOffscreen();
    this.#post({ type: 'canvas', canvas: offscreen }, [offscreen]);
  }

  /** Subscribes to or drops each track. */
  want(kinds: { video: boolean; audio: boolean }) {
    for (const kind of KINDS) {
      if (kinds[kind] === this.#wanted[kind]) continue;
      this.#wanted[kind] = kinds[kind];
      this.#failures[kind] = 0;
      this.#retryAt[kind] = 0;
      if (kinds[kind]) void this.#subscribe(kind);
      else this.#unsubscribe(kind);
    }
  }

  setMuted(muted: boolean) {
    this.#muted = muted;
    if (this.#gain) this.#gain.gain.value = muted ? 0 : 1;
  }

  close() {
    this.#closed = true;
    clearInterval(this.#check);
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
    const sub: Subscription = {
      requestId: null,
      cancelled: false,
      progressAt: performance.now(),
      pictured: false,
    };
    this.#subs[kind] = sub;
    const fullTrackName = FullTrackName.tryNew(
      Tuple.fromUtf8Path(this.#namespace),
      kind === 'video' ? VIDEO_TRACK : AUDIO_TRACK,
    );
    let res: Awaited<ReturnType<MOQtailClient['subscribe']>> | null = null;
    let failure: unknown;
    try {
      res = await this.#client.subscribe({
        fullTrackName,
        priority: kind === 'audio' ? 0 : 1,
        groupOrder: GroupOrder.Original,
        forward: true,
        locationFilter: locationFilter(LocationFilterType.NextObject),
      });
    } catch (err) {
      // RequestClosedError: the relay closed the request unanswered; the session is still up
      failure = err;
    }
    if (sub.cancelled) {
      if (res && !isRequestError(res)) void this.#client.unsubscribe(res.requestId).catch(() => {});
      return;
    }
    if (res && !isRequestError(res)) {
      sub.requestId = res.requestId;
      void this.#read(kind, sub, res.stream);
      return;
    }
    // A peer may turn a device on just before its namespace reaches the relay
    console.warn(`[media] no ${kind} from ${this.#namespace} yet`, failure ?? res?.reasonPhrase);
    if (this.#subs[kind] === sub) this.#retryLater(kind);
  }

  async #read(kind: Kind, sub: Subscription, stream: ReadableStream<MoqtObject>) {
    const reader = stream.getReader();
    try {
      while (!sub.cancelled) {
        const { done, value } = await reader.read();
        if (done) break;
        // A picture is video's progress; until then, objects may be waiting for a keyframe
        if (kind === 'audio') this.#progress(sub, kind);
        else if (sub.pictured) sub.progressAt = performance.now();
        const msg = toDecoder(kind, value);
        if (msg) this.#post(...msg);
      }
    } catch {
      // The subscription or the session ended
    } finally {
      reader.releaseLock();
    }
    // The relay or the peer ended it while we still want it
    if (!sub.cancelled && this.#subs[kind] === sub) this.#retryLater(kind);
  }

  /** Once a second: subscribe what's wanted and missing, and again what stalled. */
  #keepUp() {
    const now = performance.now();
    for (const kind of KINDS) {
      if (!this.#wanted[kind]) continue;
      const sub = this.#subs[kind];
      if (!sub) {
        if (now >= this.#retryAt[kind]) void this.#subscribe(kind);
      } else if (now - sub.progressAt > STALL_MS) {
        console.warn(
          `[media] nothing from ${this.#namespace}/${kind} for ${STALL_MS / 1000} s, subscribing again`,
        );
        this.#retryLater(kind);
      }
    }
  }

  /** Drops the track's subscription, to be asked for again after a wait that doubles each time. */
  #retryLater(kind: Kind) {
    this.#unsubscribe(kind);
    const wait = Math.min(RETRY_MS.first * 2 ** this.#failures[kind], RETRY_MS.max);
    this.#failures[kind]++;
    this.#retryAt[kind] = performance.now() + wait;
  }

  #progress(sub: Subscription, kind: Kind) {
    sub.progressAt = performance.now();
    this.#failures[kind] = 0;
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
    if (msg.type === 'frame') {
      const sub = this.#subs.video;
      if (sub) {
        sub.pictured = true;
        this.#progress(sub, 'video');
      }
      return this.events.onFrame();
    }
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
