/**
 * Copyright 2025 The MOQtail Authors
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

import {
  MOQtailClient,
  FullTrackName,
  Tuple,
  ObjectForwardingPreference,
  MoqtObject,
  Location,
  LiveTrackSource,
  PublishNamespaceError,
  ExtensionHeaders,
} from 'moqtail';

// Vite-compatible worklet URL import
import PCMPlayerProcessorURL from '../workers/pcmPlayerProcessor?url';

const SUPPORTED_VERSIONS = [0xFF00000E]; // MOQT draft 14

interface PublisherSession {
  videoController: ReadableStreamDefaultController<MoqtObject>;
  videoGroupId: number;
  videoObjectId: bigint;
  audioController: ReadableStreamDefaultController<MoqtObject>;
  audioGroupId: number;
  audioObjectId: bigint;
  chatController: ReadableStreamDefaultController<MoqtObject>; // <--- ADD THIS
  chatGroupId: number;
  chatObjectId: bigint;
}
let currentSession: PublisherSession | null = null;

// Singleton publisher client (separate from subscriber client)
let publisherClient: MOQtailClient | null = null;

// Cache for audio track alias - so mic toggle uses same alias
const audioTrackAliasCache = new Map<string, bigint>();
let audioNamespacePublished = new Set<string>();

let videoTrackAlias : bigint
let audioTrackAlias : bigint
let textTrackAlias : bigint

let videoPublishRequestId: bigint | null = null;

export async function initializePublisherSession(
  moqClient: MOQtailClient,
  roomId: string,
  userId: string
): Promise<void> {
  if (currentSession) return;

  console.log('[WebcamPublisher] Initializing persistent tracks...');

  // --- Setup Video Track ---
  videoTrackAlias = BigInt(Math.floor(Math.random() * 100000) + 1000)

const videoTrackName = generateTrackName(roomId, userId, 'video');
  const fullVideoName = createFullTrackName(videoTrackName);
  await moqClient.publishNamespace(fullVideoName.namespace);

  // Note: We no longer publish the Video Track here! 
  // We just initialize a dummy controller so currentSession is fully populated.
  let dummyVCtrl: ReadableStreamDefaultController<MoqtObject>;
  const dummyVideoStream = new ReadableStream<MoqtObject>({
    start(c) { dummyVCtrl = c; }
  });

  // --- Setup Audio Track ---

  audioTrackAlias = videoTrackAlias + BigInt(1)
  let aCtrl: ReadableStreamDefaultController<MoqtObject>;
  const audioStream = new ReadableStream<MoqtObject>({
    start(c) { aCtrl = c; }
  });

  const audioTrackName = generateTrackName(roomId, userId, 'audio');
  const fullAudioName = createFullTrackName(audioTrackName);

  audioTrackAliasCache.set(audioTrackName, audioTrackAlias);

  moqClient.addOrUpdateTrack({
    fullTrackName: fullAudioName,
    forwardingPreference: ObjectForwardingPreference.Datagram,
    trackSource: { live: new LiveTrackSource(audioStream) },
    publisherPriority: 128,
    trackAlias: audioTrackAlias,
  });

  moqClient.publish(fullAudioName, true, audioTrackAlias)
  // --- Setup Chat Track ---

  textTrackAlias = videoTrackAlias + BigInt(2)
  let cCtrl: ReadableStreamDefaultController<MoqtObject>;
  const chatStream = new ReadableStream<MoqtObject>({
    start(c) { cCtrl = c; }
  });

  const chatTrackName = generateTrackName(roomId, userId, 'text');
  const fullChatName = createFullTrackName(chatTrackName);

  moqClient.addOrUpdateTrack({
    fullTrackName: fullChatName,
    forwardingPreference: ObjectForwardingPreference.Subgroup,
    trackSource: { live: new LiveTrackSource(chatStream) },
    publisherPriority: 128,
    trackAlias: textTrackAlias, 
  });

  moqClient.publish(fullChatName, true, textTrackAlias)

  currentSession = {
    videoController: dummyVCtrl!,
    videoGroupId: 0,
    videoObjectId: 0n,
    audioController: aCtrl!,
    audioGroupId: 0,
    audioObjectId: 0n,
    chatController: cCtrl!,
    chatGroupId: 0,
    chatObjectId: 0n,
  };

  console.log('[WebcamPublisher] Persistent tracks initialized.');
}

export function publishTrack (
  moqClient: MOQtailClient,
  trackPath: string
) {

  const fullVideoName = createFullTrackName(trackPath);
   moqClient.publish(fullVideoName, true, videoTrackAlias)
}

/**
 * Connect to the MOQT relay for publishing
 * This creates a SEPARATE connection from the subscriber client
 */
export async function connectToRelayForPublishing(url: string): Promise<MOQtailClient> {
  if (publisherClient) {
    return publisherClient;
  }

  console.log('[WebcamPublisher] Connecting to relay for publishing:', url);

  publisherClient = await MOQtailClient.new({
    url,
    supportedVersions: SUPPORTED_VERSIONS,
    dataStreamTimeoutMs: 10000,
    controlStreamTimeoutMs: 5000,
    callbacks: {
      onSessionTerminated: (reason?: unknown) => {
        console.warn('[WebcamPublisher] Publisher session terminated:', reason);
        publisherClient = null;
      }
    }
  });

  console.log('[WebcamPublisher] Publisher connected to relay');
  return publisherClient;
}

/**
 * Get the publisher client (or null if not connected)
 */
export function getPublisherClient(): MOQtailClient | null {
  return publisherClient;
}

/**
 * Disconnect the publisher client
 */
export async function disconnectPublisher(): Promise<void> {
  if (publisherClient) {
    try {
      await publisherClient.disconnect();
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e) {
      // Ignore disconnect errors
    }
    publisherClient = null;
    currentSession = null;
    console.log('[WebcamPublisher] Publisher session reset.');
  }
}

// Generate a unique track name for a user in a room
export function generateTrackName(roomId: string, userId: string, trackType: 'video' | 'audio' | 'text'): string {
  return `watchparty/${roomId}/${userId}/${trackType}`;
}

// Create FullTrackName from string path
function createFullTrackName(trackPath: string): FullTrackName {
  const parts = trackPath.split('/');
  const namespace = Tuple.fromUtf8Path(parts.slice(0, -1).join('/'));
  const trackName = parts[parts.length - 1];
  return FullTrackName.tryNew(namespace, trackName);
}

/**
 * Start publishing webcam video to the MOQT relay
 */
export async function startVideoPublisher(
  moqClient: MOQtailClient, // Kept for signature compatibility, unused
  stream: MediaStream,
  trackPath: string, // Unused, we use the session
): Promise<{ stop: () => Promise<void> }> {

  if (!currentSession) {
    throw new Error("Publisher Session not initialized! Call initializePublisherSession first.");
  }

  const session = currentSession;
  let encoderActive = true;
  let videoEncoder: VideoEncoder | null = null;
  let videoReader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  let cachedVideoConfig: Uint8Array | null = null;

  // --- Encoder Setup ---
  videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (!encoderActive) return;

      const isKeyFrame = chunk.type === 'key';
      if (isKeyFrame) {
        session.videoGroupId++;
        session.videoObjectId = 0n;
      }

      if (meta?.decoderConfig?.description) {
        cachedVideoConfig = new Uint8Array(meta.decoderConfig.description as ArrayBuffer);
      }

      const frameData = new Uint8Array(chunk.byteLength);
      chunk.copyTo(frameData);

      const locHeaders = new ExtensionHeaders();
      locHeaders.addCaptureTimestamp(Number(BigInt(Date.now())));
      locHeaders.addVideoFrameMarking(isKeyFrame ? 1 : 0);

      if (isKeyFrame && cachedVideoConfig) {
        locHeaders.addVideoConfig(cachedVideoConfig);
      }

      try {
        const fullTrackName = createFullTrackName(trackPath); // Re-create just for object wrapper
        const moqt = MoqtObject.newWithPayload(
          fullTrackName,
          new Location(BigInt(session.videoGroupId), session.videoObjectId++),
          128,
          ObjectForwardingPreference.Subgroup,
          0n, // Timestamp is intentionally 0: actual capture time is carried in ExtensionHeaders
              // via addCaptureTimestamp and is extracted downstream (e.g. in moq-api.ts).
          locHeaders.build(),
          frameData,
        );

        // PUSH TO PERSISTENT CONTROLLER
        session.videoController.enqueue(moqt);
      } catch (e) {
        console.error('[WebcamPublisher] Enqueue error:', e);
      }
    },
    error: (e) => console.error('[WebcamPublisher] Encoder error:', e),
  });

  videoEncoder.configure(window.appSettings.videoEncoderConfig);

  // --- Reader Setup ---
  const videoTrack = stream.getVideoTracks()[0];
  const processor = new (window as any).MediaStreamTrackProcessor({ track: videoTrack });
  videoReader = processor.readable.getReader();
  let frameCounter = 0;

  (async () => {
    while (encoderActive) {
      try {
        const result = await videoReader!.read();
        if (result.done) break;

        const frame = result.value as VideoFrame;
        const insertKeyframe = frameCounter % 12 === 0;

        if (videoEncoder && videoEncoder.state === 'configured') {
          videoEncoder.encode(frame, { keyFrame: insertKeyframe });
          frameCounter++;
        }
        frame.close();
      } catch (e) { break; }
    }
  })();

  return {
    stop: async () => {
      console.log('[WebcamPublisher] Stopping video encoder only (keeping track alive)...');
      encoderActive = false;
      if (videoReader) await videoReader.cancel().catch(() => { });
      if (videoEncoder) { await videoEncoder.flush().catch(() => { }); videoEncoder.close(); }

      // CRITICAL: DO NOT CLOSE videoController!
    },
  };
}

/**
 * Start publishing microphone audio to the MOQT relay using datagrams
 */
export async function startAudioPublisher(
  moqClient: MOQtailClient,
  stream: MediaStream,
  trackPath: string,
): Promise<{ stop: () => Promise<void> }> {
  const fullTrackName = createFullTrackName(trackPath);

  let audioObjectId = 0n;
  let encoderActive = true;
  let audioEncoder: AudioEncoder | null = null;
  let audioContext: AudioContext | null = null;

  // Enable datagrams for audio transport
  await moqClient.startDatagrams();
  console.log('[WebcamPublisher] Datagram support enabled for audio');

  // Use cached track alias or create new one (so mic toggle uses same alias)
  let audioTrackAlias = audioTrackAliasCache.get(trackPath);
  const isFirstTime = !audioTrackAlias;
  if (!audioTrackAlias) {
    audioTrackAlias = BigInt(Math.floor(Math.random() * 100000) + 2000);
    audioTrackAliasCache.set(trackPath, audioTrackAlias);
  }
  
  // Create AudioEncoder
  const config = window.appSettings.audioEncoderConfig;
  let datagramCount = 0;

  audioEncoder = new AudioEncoder({
    output: (chunk) => {
      if (!encoderActive) return;

      const payload = new Uint8Array(chunk.byteLength);
      chunk.copyTo(payload);

      datagramCount++;
      const currentObjId = audioObjectId;
      /*
      if (datagramCount <= 1000) {
        const firstBytes = Array.from(payload.slice(0, 16)).map(b => b.toString(16).padStart(2, '0')).join(' ');
        console.log(`[WebcamPublisher] SEND Audio #${datagramCount}, objId=${currentObjId}, size=${payload.byteLength}, bytes: ${firstBytes}`);
      } else if (datagramCount % 1 === 0) {
        console.log(`[WebcamPublisher] Audio datagram #${datagramCount}, objId=${currentObjId}, payload size: ${payload.byteLength}`);
      }
      */
      try {
        const moqt = MoqtObject.newWithPayload(
          fullTrackName,
          new Location(0n, audioObjectId++),
          128,
          ObjectForwardingPreference.Datagram,
          0n,
          null,
          payload,
        );

        moqClient.sendDatagram(audioTrackAlias, moqt).then(() => {
          if (datagramCount % 50 === 1) {
            console.log(`[WebcamPublisher] Datagram #${datagramCount} sent successfully`);
          }
        }).catch((err: unknown) => {
          console.error('[WebcamPublisher] sendDatagram failed:', err);
        });
      } catch (e) {
        console.error('[WebcamPublisher] Error creating audio datagram:', e);
      }
    },
    error: (error) => {
      console.error('[WebcamPublisher] AudioEncoder error:', error);
    },
  });

  audioEncoder.configure(config);
  console.log('[WebcamPublisher] AudioEncoder configured for datagrams:', config);

  // Setup Web Audio API to capture audio using AudioWorklet
  audioContext = new AudioContext({ sampleRate: 48000 });
  
  // Load the audio encoder worklet
  await audioContext.audioWorklet.addModule(PCMPlayerProcessorURL);
  
  const source = audioContext.createMediaStreamSource(stream);
  const audioNode = new AudioWorkletNode(audioContext, 'audio-encoder-processor');
  source.connect(audioNode);
  audioNode.connect(audioContext.destination);

  // PCM buffer management - collect 960 samples (20ms @ 48kHz) before encoding
  const AUDIO_PACKET_SAMPLES = 960;
  let pcmBuffer: Float32Array[] = [];

  audioNode.port.onmessage = (event) => {
    if (!encoderActive || !audioEncoder) return;

    const samples = event.data as Float32Array;
    pcmBuffer.push(samples);

    // Calculate total samples in buffer
    let totalSamples = pcmBuffer.reduce((sum, arr) => sum + arr.length, 0);
    
    // When we have enough samples, encode them
    while (totalSamples >= AUDIO_PACKET_SAMPLES) {
      const out = new Float32Array(AUDIO_PACKET_SAMPLES);
      let offset = 0;
      
      while (offset < AUDIO_PACKET_SAMPLES && pcmBuffer.length > 0) {
        const needed = AUDIO_PACKET_SAMPLES - offset;
        const chunk = pcmBuffer[0];
        
        if (chunk.length <= needed) {
          out.set(chunk, offset);
          offset += chunk.length;
          pcmBuffer.shift();
        } else {
          out.set(chunk.subarray(0, needed), offset);
          pcmBuffer[0] = chunk.subarray(needed);
          offset += needed;
        }
      }
      
      try {
        const audioData = new AudioData({
          format: 'f32',
          sampleRate: 48000,
          numberOfFrames: AUDIO_PACKET_SAMPLES,
          numberOfChannels: 1,
          timestamp: performance.now() * 1000,
          data: out.buffer,
        });
        
        audioEncoder.encode(audioData);
        audioData.close();
      } catch (e) {
        // Ignore encoding errors
      }
      
      totalSamples -= AUDIO_PACKET_SAMPLES;
    }
  };

  console.log('[WebcamPublisher] Audio publishing started (datagrams):', trackPath);

  // Return stop function
  return {
    stop: async () => {
      console.log('[WebcamPublisher] Stopping audio publisher...');
      encoderActive = false;

      if (audioEncoder) {
        try {
          await audioEncoder.flush();
          audioEncoder.close();
        } catch (e) {
          // Ignore close errors
        }
        audioEncoder = null;
      }

      if (audioContext) {
        try {
          await audioContext.close();
        } catch (e) {
          // Ignore close errors
        }
        audioContext = null;
      }

      console.log('[WebcamPublisher] Audio publisher stopped');
    },
  };
}

export function sendChatMessage(roomId: string, userId: string, messageText: string) {
  if (!currentSession) return;

  const session = currentSession;
  const payload = new TextEncoder().encode(messageText);

  // Re-create full name just for the object wrapper
  const trackPath = generateTrackName(roomId, userId, 'text');
  const fullTrackName = createFullTrackName(trackPath);

  try {
    const moqt = MoqtObject.newWithPayload(
      fullTrackName,
      new Location(BigInt(session.chatGroupId++), 0n), // New group for every message
      128,
      ObjectForwardingPreference.Subgroup,
      0n,
      null,
      payload,
    );
    session.chatController.enqueue(moqt);
    console.log('[WebcamPublisher] Sent chat message:', messageText);
  } catch (e) {
    console.error('[WebcamPublisher] Error sending chat:', e);
  }
}
/**
 * Get user media (webcam + mic)
 */
export async function getUserMediaStream(
  video: boolean = true,
  audio: boolean = true,
): Promise<MediaStream> {
  const constraints: MediaStreamConstraints = {};

  if (video) {
    constraints.video = {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 25 },
    };
  }

  if (audio) {
    constraints.audio = {
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
    };
  }

  return navigator.mediaDevices.getUserMedia(constraints);
}

/**
 * Stop all tracks in a MediaStream
 */
export function stopMediaStream(stream: MediaStream | null): void {
  if (stream) {
    stream.getTracks().forEach((track) => {
      track.stop();
    });
  }
}

/**
 * Dynamically announces the video track to the relay and initializes a fresh data stream.
 */
export async function startVideoPublishing(moqClient: MOQtailClient, trackPath: string) {
  if (!currentSession) return;

  // 1. Create a completely fresh stream and reset Group IDs so the Init Segment goes out as Group 0
  let vCtrl: ReadableStreamDefaultController<MoqtObject>;
  const videoStream = new ReadableStream<MoqtObject>({
    start(c) { vCtrl = c; }
  });
  
  currentSession.videoController = vCtrl!;
  currentSession.videoGroupId = 0;
  currentSession.videoObjectId = 0n;

  // 2. Generate a fresh Alias to avoid Relay collisions on republish
  const fullVideoName = createFullTrackName(trackPath);
  videoTrackAlias = BigInt(Math.floor(Math.random() * 100000) + 1000);

  moqClient.addOrUpdateTrack({
    fullTrackName: fullVideoName,
    forwardingPreference: ObjectForwardingPreference.Subgroup,
    trackSource: { live: new LiveTrackSource(videoStream) },
    publisherPriority: 128,
    trackAlias: videoTrackAlias,
  });

  // 3. Send the Publish Control Message
  const res = await moqClient.publish(fullVideoName, true, videoTrackAlias);
  
  if (res && 'requestId' in res) {
    videoPublishRequestId = res.requestId;
    console.log(`[WebcamPublisher] Video published. Request ID: ${videoPublishRequestId}`);
  }
}

/**
 * Tears down the video track by sending PublishDone.
 */
export async function stopVideoPublishing(moqClient: MOQtailClient) {
  if (videoPublishRequestId !== null) {
    console.log(`[WebcamPublisher] Sending PublishDone for Request ID: ${videoPublishRequestId}`);
    try {
      await moqClient.publishDone(videoPublishRequestId);
    } catch (e) {
      console.warn('[WebcamPublisher] Failed to send PublishDone', e);
    }
    videoPublishRequestId = null;
  }
}