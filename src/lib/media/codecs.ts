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

/** Webcam and mic settings: the old app's, as `apps/meet` uses them. */

export const CAMERA = { width: 640, height: 360, frameRate: 25 } as const;
/**
 * A keyframe, and so a new group, this often, ms: the old app's 50 frames at 25 fps. Counted in
 * time, not frames, because a webcam slows down in low light, and someone joining sees nothing
 * until the next keyframe.
 */
export const KEYFRAME_INTERVAL_MS = 2000;

export const VIDEO_CODEC = 'avc1.42E01F';
export const VIDEO_BITRATE = 300_000;

export const AUDIO_SAMPLE_RATE = 48_000;
/** 20 ms of mono audio at 48 kHz: one Opus frame, one object. */
export const AUDIO_FRAME_SAMPLES = 960;
export const AUDIO_BITRATE = 64_000;
/** A new audio group every this many ms, so a late subscriber starts on a group boundary. */
export const AUDIO_GROUP_MS = 2000;

export const videoEncoderConfig = (width: number, height: number): VideoEncoderConfig => ({
  codec: VIDEO_CODEC,
  width,
  height,
  bitrate: VIDEO_BITRATE,
  framerate: CAMERA.frameRate,
  latencyMode: 'realtime',
  // 'avc' puts the SPS/PPS in the decoder description, which keyframes carry as LOC video config
  avc: { format: 'avc' },
});

export const audioEncoderConfig: AudioEncoderConfig = {
  codec: 'opus',
  sampleRate: AUDIO_SAMPLE_RATE,
  numberOfChannels: 1,
  bitrate: AUDIO_BITRATE,
};

export const VIDEO_DECODER_CODEC = VIDEO_CODEC;
export const audioDecoderConfig: AudioDecoderConfig = {
  codec: 'opus',
  sampleRate: AUDIO_SAMPLE_RATE,
  numberOfChannels: 1,
};

/** Whether this browser can send a webcam and a mic (WebCodecs encoders). */
export const canSendVideo = () => typeof VideoEncoder !== 'undefined';
export const canSendAudio = () => typeof AudioEncoder !== 'undefined';
