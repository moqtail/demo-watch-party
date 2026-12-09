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

/** Chrome's MediaStreamTrackProcessor, which the DOM typings don't have yet. */
interface TrackProcessor {
  readonly readable: ReadableStream<VideoFrame>;
}
type TrackProcessorConstructor = new (init: { track: MediaStreamTrack }) => TrackProcessor;

/**
 * Calls `onFrame` with each frame of a camera track until the returned function is called; the
 * callee closes the frames. Uses MediaStreamTrackProcessor where there is one (Chrome), else a
 * hidden <video> and requestVideoFrameCallback (Safari).
 */
export function readFrames(track: MediaStreamTrack, onFrame: (frame: VideoFrame) => void) {
  const Processor = (globalThis as { MediaStreamTrackProcessor?: TrackProcessorConstructor })
    .MediaStreamTrackProcessor;
  let stopped = false;

  if (Processor) {
    const reader = new Processor({ track }).readable.getReader();
    void (async () => {
      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) return;
        if (stopped) value.close();
        else onFrame(value);
      }
    })().catch(() => {
      // The track ended
    });
    return () => {
      stopped = true;
      reader.cancel().catch(() => {});
    };
  }

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  video.play().catch(() => {});
  let handle = 0;
  const next = () => {
    if (stopped) return;
    try {
      onFrame(new VideoFrame(video, { timestamp: Math.round(performance.now() * 1000) }));
    } catch {
      // No frame yet
    }
    handle = video.requestVideoFrameCallback(next);
  };
  handle = video.requestVideoFrameCallback(next);
  return () => {
    stopped = true;
    video.cancelVideoFrameCallback(handle);
    video.srcObject = null;
  };
}
