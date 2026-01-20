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
} from 'moqtail-ts';

const SUPPORTED_VERSIONS = [0xFF00000E]; // MOQT draft 14

// Singleton publisher client (separate from subscriber client)
let publisherClient: MOQtailClient | null = null;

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
    } catch (e) {
      // Ignore disconnect errors
    }
    publisherClient = null;
  }
}

// Generate a unique track name for a user in a room
export function generateTrackName(roomId: string, userId: string, trackType: 'video' | 'audio'): string {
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
  moqClient: MOQtailClient,
  stream: MediaStream,
  trackPath: string,
): Promise<{ stop: () => Promise<void> }> {
  const fullTrackName = createFullTrackName(trackPath);
  
  let videoStreamController: ReadableStreamDefaultController<MoqtObject> | null = null;
  let videoGroupId = 0;
  let videoObjectId = 0n;
  let frameCounter = 0;
  let encoderActive = true;
  let videoEncoder: VideoEncoder | null = null;
  let videoReader: ReadableStreamDefaultReader<VideoFrame> | null = null;

  // Create ReadableStream for video
  const videoStream = new ReadableStream<MoqtObject>({
    start(controller) {
      videoStreamController = controller;
    },
    cancel() {
      videoStreamController = null;
    },
  });

  // Register track with relay using LiveTrackSource pattern
  const videoContentSource = new LiveTrackSource(videoStream);
  
  moqClient.addOrUpdateTrack({
    fullTrackName,
    forwardingPreference: ObjectForwardingPreference.Subgroup,
    trackSource: { live: videoContentSource },
    publisherPriority: 128,
    trackAlias: BigInt(Math.floor(Math.random() * 100000) + 1000),
  });

  // Publish the namespace
  try {
    const publishResult = await moqClient.publishNamespace(fullTrackName.namespace);
    if (publishResult instanceof PublishNamespaceError) {
      console.warn('[WebcamPublisher] PublishNamespace error:', publishResult);
    } else {
      console.log('[WebcamPublisher] Namespace published successfully');
    }
  } catch (error) {
    console.warn('[WebcamPublisher] PublishNamespace failed (may already be published):', error);
  }

  console.log('[WebcamPublisher] Registered video track:', trackPath);

  // Create VideoEncoder
  const createVideoEncoder = () => {
    const config = window.appSettings.videoEncoderConfig;
    
    videoEncoder = new VideoEncoder({
      output: (chunk, _meta) => {
        if (!encoderActive || !videoStreamController) {
          console.warn('[WebcamPublisher] Skipping frame - encoder inactive or no controller');
          return;
        }

        // Increment group on keyframes
        if (chunk.type === 'key') {
          videoGroupId++;
          videoObjectId = 0n;
          console.log('[WebcamPublisher] Keyframe - new group:', videoGroupId);
        }

        // Copy frame data
        const frameData = new Uint8Array(chunk.byteLength);
        chunk.copyTo(frameData);

        // Build extension headers (simplified - capture timestamp)
        const captureTime = BigInt(Date.now());

        // Create MoqtObject and enqueue
        try {
          const moqt = MoqtObject.newWithPayload(
            fullTrackName,
            new Location(BigInt(videoGroupId), videoObjectId++),
            128, // publisherPriority
            ObjectForwardingPreference.Subgroup,
            captureTime,
            null, // extension headers (simplified)
            frameData,
          );
          videoStreamController.enqueue(moqt);
          
          // Log every 25 frames (once per second at 25fps)
          if (Number(videoObjectId) % 25 === 0) {
            console.log(`[WebcamPublisher] Published frame group=${videoGroupId} object=${videoObjectId} size=${frameData.byteLength}`);
          }
        } catch (e) {
          console.error('[WebcamPublisher] Error enqueueing video frame:', e);
        }
      },
      error: (error) => {
        console.error('[WebcamPublisher] VideoEncoder error:', error);
      },
    });

    videoEncoder.configure(config);
    console.log('[WebcamPublisher] VideoEncoder configured:', config);
  };

  createVideoEncoder();

  // Get video track and create reader using MediaStreamTrackProcessor
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    throw new Error('No video track available in stream');
  }

  // Check for MediaStreamTrackProcessor support
  if (typeof (window as any).MediaStreamTrackProcessor === 'undefined') {
    throw new Error('MediaStreamTrackProcessor is not supported in this browser');
  }

  const processor = new (window as any).MediaStreamTrackProcessor({ track: videoTrack });
  videoReader = processor.readable.getReader();
  console.log('[WebcamPublisher] MediaStreamTrackProcessor created, starting read loop');

  // Read and encode loop
  const readAndEncode = async () => {
    console.log('[WebcamPublisher] Read/encode loop started');
    while (encoderActive) {
      try {
        const result = await videoReader!.read();
        if (result.done) {
          console.log('[WebcamPublisher] Video reader done');
          break;
        }

        const frame = result.value as VideoFrame;
        
        // Insert keyframe every 50 frames (2s at 25fps)
        const insertKeyframe = frameCounter % 50 === 0;
        
        try {
          if (videoEncoder && videoEncoder.state === 'configured') {
            videoEncoder.encode(frame, { keyFrame: insertKeyframe });
            frameCounter++;
            
            // Log every 100 frames
            if (frameCounter % 100 === 0) {
              console.log(`[WebcamPublisher] Encoded ${frameCounter} frames`);
            }
          } else {
            console.warn('[WebcamPublisher] Encoder not ready, state:', videoEncoder?.state);
          }
        } catch (encodeError) {
          console.error('[WebcamPublisher] Error encoding frame:', encodeError);
        } finally {
          frame.close();
        }
      } catch (readError) {
        if (encoderActive) {
          console.error('[WebcamPublisher] Error reading frame:', readError);
        }
        break;
      }
    }
    console.log('[WebcamPublisher] Read/encode loop ended');
  };

  // Start the read loop
  readAndEncode();
  console.log('[WebcamPublisher] Video publishing started:', trackPath);

  // Return stop function
  return {
    stop: async () => {
      console.log('[WebcamPublisher] Stopping video publisher...');
      encoderActive = false;

      if (videoReader) {
        try {
          await videoReader.cancel();
        } catch (e) {
          // Ignore cancel errors
        }
        videoReader = null;
      }

      if (videoEncoder) {
        try {
          await videoEncoder.flush();
          videoEncoder.close();
        } catch (e) {
          // Ignore close errors
        }
        videoEncoder = null;
      }

      if (videoStreamController) {
        try {
          videoStreamController.close();
        } catch (e) {
          // Ignore close errors
        }
        videoStreamController = null;
      }

      console.log('[WebcamPublisher] Video publisher stopped');
    },
  };
}

/**
 * Start publishing microphone audio to the MOQT relay
 */
export async function startAudioPublisher(
  moqClient: MOQtailClient,
  stream: MediaStream,
  trackPath: string,
): Promise<{ stop: () => Promise<void> }> {
  const fullTrackName = createFullTrackName(trackPath);
  
  let audioStreamController: ReadableStreamDefaultController<MoqtObject> | null = null;
  let audioGroupId = 0;
  let audioObjectId = 0n;
  let encoderActive = true;
  let audioEncoder: AudioEncoder | null = null;
  let audioContext: AudioContext | null = null;

  // Increment group every 2 seconds
  const groupInterval = setInterval(() => {
    audioGroupId++;
    audioObjectId = 0n;
  }, 2000);

  // Create ReadableStream for audio
  const audioStream = new ReadableStream<MoqtObject>({
    start(controller) {
      audioStreamController = controller;
    },
    cancel() {
      audioStreamController = null;
    },
  });

  // Register track with relay
  const audioContentSource = new LiveTrackSource(audioStream);
  
  moqClient.addOrUpdateTrack({
    fullTrackName,
    forwardingPreference: ObjectForwardingPreference.Subgroup,
    trackSource: { live: audioContentSource },
    publisherPriority: 128,
    trackAlias: BigInt(Math.floor(Math.random() * 100000) + 2000),
  });

  // Publish the namespace so relay knows we're publishing
  try {
    const publishResult = await moqClient.publishNamespace(fullTrackName.namespace);
    if (publishResult instanceof PublishNamespaceError) {
      console.warn('[WebcamPublisher] PublishNamespace error:', publishResult);
    } else {
      console.log('[WebcamPublisher] Audio namespace published successfully');
    }
  } catch (error) {
    console.warn('[WebcamPublisher] Audio publishNamespace failed (may already be published):', error);
  }

  console.log('[WebcamPublisher] Registered audio track:', trackPath);

  // Create AudioEncoder
  const config = window.appSettings.audioEncoderConfig;

  audioEncoder = new AudioEncoder({
    output: (chunk) => {
      if (!encoderActive || !audioStreamController) return;

      const payload = new Uint8Array(chunk.byteLength);
      chunk.copyTo(payload);

      const captureTime = BigInt(Date.now());

      try {
        const moqt = MoqtObject.newWithPayload(
          fullTrackName,
          new Location(BigInt(audioGroupId), audioObjectId++),
          128,
          ObjectForwardingPreference.Subgroup,
          captureTime,
          null,
          payload,
        );
        audioStreamController.enqueue(moqt);
      } catch (e) {
        console.error('[WebcamPublisher] Error enqueueing audio:', e);
      }
    },
    error: (error) => {
      console.error('[WebcamPublisher] AudioEncoder error:', error);
    },
  });

  audioEncoder.configure(config);
  console.log('[WebcamPublisher] AudioEncoder configured:', config);

  // Setup Web Audio API to capture audio
  audioContext = new AudioContext({ sampleRate: 48000 });
  const source = audioContext.createMediaStreamSource(stream);
  
  // Create a script processor to capture audio data
  const BUFFER_SIZE = 960; // 20ms at 48kHz
  const scriptNode = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1);
  
  scriptNode.onaudioprocess = (event) => {
    if (!encoderActive || !audioEncoder) return;
    
    const inputData = event.inputBuffer.getChannelData(0);
    
    try {
      const audioData = new AudioData({
        format: 'f32',
        sampleRate: 48000,
        numberOfFrames: inputData.length,
        numberOfChannels: 1,
        timestamp: performance.now() * 1000,
        data: inputData.buffer,
      });
      
      audioEncoder.encode(audioData);
      audioData.close();
    } catch (e) {
      // Ignore encoding errors
    }
  };

  source.connect(scriptNode);
  scriptNode.connect(audioContext.destination);
  
  console.log('[WebcamPublisher] Audio publishing started:', trackPath);

  // Return stop function
  return {
    stop: async () => {
      console.log('[WebcamPublisher] Stopping audio publisher...');
      encoderActive = false;
      clearInterval(groupInterval);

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

      if (audioStreamController) {
        try {
          audioStreamController.close();
        } catch (e) {
          // Ignore close errors
        }
        audioStreamController = null;
      }

      console.log('[WebcamPublisher] Audio publisher stopped');
    },
  };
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
