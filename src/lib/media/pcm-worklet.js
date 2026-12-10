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

// AudioWorklet processors, from moqtail/moqtail apps/meet. Plain JS: the worklet loads this file
// as it is.

/** Plays PCM chunks posted to its port. Keeps at most MAX_QUEUED samples, dropping the oldest. */
class PcmPlayer extends AudioWorkletProcessor {
  static MAX_QUEUED = 24000; // 0.5 s at 48 kHz

  constructor() {
    super();
    this.chunks = [];
    this.offset = 0;
    this.queued = 0;
    this.port.onmessage = event => {
      const chunk = event.data;
      this.chunks.push(chunk);
      this.queued += chunk.length;
      while (this.queued - this.offset > PcmPlayer.MAX_QUEUED && this.chunks.length > 1) {
        this.queued -= this.chunks.shift().length;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0][0];
    let i = 0;
    while (i < out.length && this.chunks.length) {
      const chunk = this.chunks[0];
      const n = Math.min(out.length - i, chunk.length - this.offset);
      out.set(chunk.subarray(this.offset, this.offset + n), i);
      i += n;
      this.offset += n;
      if (this.offset === chunk.length) {
        this.chunks.shift();
        this.queued -= chunk.length;
        this.offset = 0;
      }
    }
    out.fill(0, i);
    return true;
  }
}
registerProcessor('pcm-player', PcmPlayer);

/** Posts every captured mono block (128 samples) to its port. */
class PcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) this.port.postMessage(channel.slice());
    return true;
  }
}
registerProcessor('pcm-capture', PcmCapture);
