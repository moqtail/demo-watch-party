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
 * One peer's decoder, after moqtail/moqtail `apps/meet`'s decoderWorker: H.264 frames drawn on the
 * tile's canvas, Opus frames decoded to PCM for the page to play.
 */
import { audioDecoderConfig, VIDEO_DECODER_CODEC } from './codecs';

export type DecoderIn =
  | { type: 'canvas'; canvas: OffscreenCanvas }
  | { type: 'video'; data: ArrayBuffer; key: boolean; timestamp: number; config?: ArrayBuffer }
  | { type: 'audio'; data: ArrayBuffer; timestamp: number }
  | { type: 'reset' };

export type DecoderOut = { type: 'pcm'; samples: Float32Array } | { type: 'frame' };

const scope = self as unknown as DedicatedWorkerGlobalScope;

let ctx: OffscreenCanvasRenderingContext2D | null = null;
let video: VideoDecoder | null = null;
let audio: AudioDecoder | null = null;
let waitingForKey = true;
let drawn = false;

function post(msg: DecoderOut, transfer: Transferable[] = []) {
  scope.postMessage(msg, transfer);
}

function draw(frame: VideoFrame) {
  try {
    if (!ctx) return;
    const w = frame.displayWidth;
    const h = frame.displayHeight;
    if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
      ctx.canvas.width = w;
      ctx.canvas.height = h;
    }
    ctx.drawImage(frame, 0, 0, w, h);
    if (!drawn) {
      drawn = true;
      post({ type: 'frame' });
    }
  } finally {
    frame.close();
  }
}

function resetVideo() {
  waitingForKey = true;
  drawn = false;
  if (video && video.state !== 'closed') video.close();
  video = null;
  ctx?.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

function decodeVideo(msg: Extract<DecoderIn, { type: 'video' }>) {
  // A keyframe carries the decoder description (SPS/PPS): (re)configure on it
  if (msg.key && msg.config) {
    if (!video || video.state === 'closed') {
      video = new VideoDecoder({
        output: draw,
        error: err => {
          console.warn('[media] video decoder error', err);
          resetVideo();
        },
      });
    }
    video.configure({
      codec: VIDEO_DECODER_CODEC,
      description: msg.config,
      optimizeForLatency: true,
    });
    waitingForKey = false;
  }
  if (!video || video.state !== 'configured' || waitingForKey) return;
  video.decode(
    new EncodedVideoChunk({
      type: msg.key ? 'key' : 'delta',
      timestamp: msg.timestamp,
      data: msg.data,
    }),
  );
}

function decodeAudio(msg: Extract<DecoderIn, { type: 'audio' }>) {
  if (!audio || audio.state === 'closed') {
    audio = new AudioDecoder({
      output: data => {
        const samples = new Float32Array(data.numberOfFrames);
        data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
        data.close();
        post({ type: 'pcm', samples }, [samples.buffer]);
      },
      error: err => {
        console.warn('[media] audio decoder error', err);
        audio = null;
      },
    });
    audio.configure(audioDecoderConfig);
  }
  audio.decode(new EncodedAudioChunk({ type: 'key', timestamp: msg.timestamp, data: msg.data }));
}

scope.onmessage = (event: MessageEvent<DecoderIn>) => {
  const msg = event.data;
  try {
    switch (msg.type) {
      case 'canvas':
        ctx = msg.canvas.getContext('2d');
        return;
      case 'video':
        return decodeVideo(msg);
      case 'audio':
        return decodeAudio(msg);
      case 'reset':
        return resetVideo();
    }
  } catch (err) {
    console.warn('[media] decode failed', err);
  }
};
