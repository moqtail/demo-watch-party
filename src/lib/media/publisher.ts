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
import { LiveTrackSource, type MOQtailClient, type Track } from 'moqtail/client';
import {
  FullTrackName,
  Location,
  LOCProperties,
  MoqtObject,
  ObjectForwardingPreference,
  isRequestError,
  Tuple,
} from 'moqtail/model';
import { AUDIO_TRACK, VIDEO_TRACK } from '@/lib/party/ids';
import { audioContext, level } from './audio';
import {
  AUDIO_FRAME_SAMPLES,
  AUDIO_GROUP_MS,
  audioEncoderConfig,
  CAMERA,
  KEYFRAME_INTERVAL_MS,
  videoEncoderConfig,
} from './codecs';
import { readFrames } from './frames';

const PRIORITY = 128;
/** Frames waiting in the video encoder past this are dropped, so a slow encoder doesn't lag. */
const MAX_ENCODE_QUEUE = 2;

/**
 * A track subscribers pull from (SUBSCRIBE), fed object by object. It outlives the encoder that
 * feeds it: turning the camera off and on again continues its groups, as the relay expects.
 */
class OutTrack {
  readonly #client: MOQtailClient;
  readonly #track: Track;
  #controller: ReadableStreamDefaultController<MoqtObject> | null = null;
  #group = -1n;
  #object = 0n;

  constructor(client: MOQtailClient, namespace: string, name: string) {
    this.#client = client;
    const fullTrackName = FullTrackName.tryNew(Tuple.fromUtf8Path(namespace), name);
    const stream = new ReadableStream<MoqtObject>({
      start: controller => {
        this.#controller = controller;
      },
      cancel: () => {
        this.#controller = null;
      },
    });
    this.#track = {
      fullTrackName,
      trackSource: { live: new LiveTrackSource(stream) },
      publisherPriority: PRIORITY,
    };
    client.addOrUpdateTrack(this.#track);
  }

  nextGroup() {
    this.#group++;
    this.#object = 0n;
  }

  send(properties: LOCProperties, payload: Uint8Array) {
    if (this.#group < 0n) this.nextGroup();
    this.#controller?.enqueue(
      MoqtObject.newWithPayload(
        this.#track.fullTrackName,
        new Location(this.#group, this.#object++),
        PRIORITY,
        ObjectForwardingPreference.Subgroup,
        0n,
        properties.build(),
        payload,
      ),
    );
  }

  close() {
    try {
      this.#controller?.close();
    } catch {
      // Already closed
    }
    this.#controller = null;
    this.#client.removeTrack(this.#track);
  }
}

const even = (n: number | undefined, fallback: number) => 2 * Math.round((n ?? fallback) / 2);
const nowUs = () => Date.now() * 1000;

/** Our webcam on the `video` track: H.264, a keyframe (and a new group) every KEYFRAME_INTERVAL_MS. */
async function startCamera(track: OutTrack) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: CAMERA.width },
      height: { ideal: CAMERA.height },
      frameRate: { ideal: CAMERA.frameRate },
    },
  });
  const videoTrack = stream.getVideoTracks()[0]!;
  const settings = videoTrack.getSettings();
  let description: Uint8Array | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const key = chunk.type === 'key';
      const desc = meta?.decoderConfig?.description;
      if (desc) {
        description = ArrayBuffer.isView(desc)
          ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength).slice()
          : new Uint8Array(desc as ArrayBuffer).slice();
      }
      if (key) track.nextGroup();
      const properties = new LOCProperties().addTimestamp(nowUs()).addVideoFrameMarking(key);
      // Keyframes carry the decoder description, so a subscriber can start at any group
      if (key && description) properties.addVideoConfig(description);
      const payload = new Uint8Array(chunk.byteLength);
      chunk.copyTo(payload);
      track.send(properties, payload);
    },
    error: err => console.error('[media] video encoder', err),
  });
  encoder.configure(
    videoEncoderConfig(even(settings.width, CAMERA.width), even(settings.height, CAMERA.height)),
  );

  let lastKey = -Infinity;
  const stopFrames = readFrames(videoTrack, frame => {
    if (encoder.state !== 'configured' || encoder.encodeQueueSize > MAX_ENCODE_QUEUE) {
      frame.close();
      return;
    }
    const now = performance.now();
    const keyFrame = now - lastKey >= KEYFRAME_INTERVAL_MS;
    if (keyFrame) lastKey = now;
    encoder.encode(frame, { keyFrame });
    frame.close();
  });

  return {
    stream,
    stop() {
      stopFrames();
      for (const t of stream.getTracks()) t.stop();
      if (encoder.state !== 'closed') encoder.close();
    },
  };
}

/** Our mic on the `audio` track: Opus, 20 ms per object, a new group every AUDIO_GROUP_MS. */
async function startMic(track: OutTrack, onLevel: (rms: number) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });
  const ctx = await audioContext();
  const source = ctx.createMediaStreamSource(stream);
  const capture = new AudioWorkletNode(ctx, 'pcm-capture');
  source.connect(capture);
  // It outputs silence; connected so the graph keeps it running
  capture.connect(ctx.destination);

  const encoder = new AudioEncoder({
    output: chunk => {
      const payload = new Uint8Array(chunk.byteLength);
      chunk.copyTo(payload);
      track.send(new LOCProperties().addTimestamp(nowUs()), payload);
    },
    error: err => console.error('[media] audio encoder', err),
  });
  encoder.configure(audioEncoderConfig);
  const groups = setInterval(() => track.nextGroup(), AUDIO_GROUP_MS);

  const frame = new Float32Array(AUDIO_FRAME_SAMPLES);
  let filled = 0;
  let timestamp = 0;
  capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
    let block = event.data;
    while (block.length) {
      const n = Math.min(block.length, AUDIO_FRAME_SAMPLES - filled);
      frame.set(block.subarray(0, n), filled);
      filled += n;
      block = block.subarray(n);
      if (filled < AUDIO_FRAME_SAMPLES) break;
      filled = 0;
      onLevel(level(frame));
      if (encoder.state !== 'configured') continue;
      const data = new AudioData({
        format: 'f32',
        sampleRate: ctx.sampleRate,
        numberOfFrames: AUDIO_FRAME_SAMPLES,
        numberOfChannels: 1,
        timestamp,
        data: frame.slice(),
      });
      timestamp += (AUDIO_FRAME_SAMPLES / ctx.sampleRate) * 1e6;
      encoder.encode(data);
      data.close();
    }
  };

  return {
    stop() {
      clearInterval(groups);
      capture.port.onmessage = null;
      source.disconnect();
      capture.disconnect();
      for (const t of stream.getTracks()) t.stop();
      if (encoder.state !== 'closed') encoder.close();
      onLevel(0);
    },
  };
}

/**
 * Our webcam and mic in a room, under `moqtail/watch-party-media/<room>/<userId>`. Subscribers
 * pull the `video` and `audio` tracks with SUBSCRIBE when our `meta` says they're on.
 */
export class MediaPublisher {
  readonly #client: MOQtailClient;
  readonly #namespace: string;
  #announced: Promise<void> | null = null;
  #video: OutTrack | null = null;
  #audio: OutTrack | null = null;
  #camera: Awaited<ReturnType<typeof startCamera>> | null = null;
  #mic: Awaited<ReturnType<typeof startMic>> | null = null;

  constructor(client: MOQtailClient, namespace: string) {
    this.#client = client;
    this.#namespace = namespace;
  }

  /** Turns the webcam on; returns its stream for the local preview. */
  async startCamera(): Promise<MediaStream> {
    await this.#announce();
    this.#video ??= new OutTrack(this.#client, this.#namespace, VIDEO_TRACK);
    this.#camera?.stop();
    this.#camera = await startCamera(this.#video);
    return this.#camera.stream;
  }

  stopCamera() {
    this.#camera?.stop();
    this.#camera = null;
  }

  async startMic(onLevel: (rms: number) => void) {
    await this.#announce();
    this.#audio ??= new OutTrack(this.#client, this.#namespace, AUDIO_TRACK);
    this.#mic?.stop();
    this.#mic = await startMic(this.#audio, onLevel);
  }

  stopMic() {
    this.#mic?.stop();
    this.#mic = null;
  }

  /**
   * Everything off, and the namespace and tracks gone. The namespace goes first, so the relay
   * stops forwarding SUBSCRIBEs for tracks we're about to remove.
   */
  async close() {
    this.stopCamera();
    this.stopMic();
    if (this.#announced) {
      this.#announced = null;
      await this.#client.unpublishNamespace(Tuple.fromUtf8Path(this.#namespace)).catch(() => {});
    }
    this.#video?.close();
    this.#audio?.close();
    this.#video = this.#audio = null;
  }

  #announce(): Promise<void> {
    this.#announced ??= (async () => {
      const res = await this.#client.publishNamespace(Tuple.fromUtf8Path(this.#namespace));
      if (isRequestError(res)) {
        this.#announced = null;
        throw new Error(`the relay refused our media: ${res.reasonPhrase}`);
      }
    })();
    return this.#announced;
  }
}
