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

import type { FragmentRange } from './types';

// Vite-compatible worklet URL import
import PCMPlayerProcessorURL from './workers/pcmPlayerProcessor?url';
// Vite-compatible worker import
import DecoderWorker from './workers/decoderWorker?worker';

import {
  MOQtailClient,
  FetchType,
  GroupOrder,
  FullTrackName,
  Location,
  FetchError,
  Tuple,
  FilterType,
  SubscribeError,
  MoqtObject,
  ExtensionHeaders,
  ExtensionHeader,
  PublishOk,
  PublishError,
  ReasonPhrase,
} from 'moqtail';

const MOQ_RELAY_URL = window.appSettings.relayUrl;
const SUPPORTED_VERSIONS = [0xFF00000E]; //constants -> draft 14

let moqClient: MOQtailClient | null = null;

const activeSubscriptionIds = new Set<bigint>();

// Global datagram reader - shared across all audio subscriptions
let globalDatagramReader: ReadableStreamDefaultReader<MoqtObject> | null = null;
let globalDatagramReaderRunning = false;

const inboundTrackMap = new Map();

// Handler registry: trackName -> handler function
type DatagramHandler = (moqtObject: MoqtObject) => void;
const datagramHandlers = new Map<string, DatagramHandler>();

async function ensureGlobalDatagramReader(client: MOQtailClient): Promise<void> {
  if (globalDatagramReaderRunning) return;

  // Start datagram reception if not already
  await client.startDatagrams();



  globalDatagramReader = client.receivedDatagramObjects.getReader();
  globalDatagramReaderRunning = true;

  console.log('[moq-api] Global datagram reader started');

  // Start reading loop
  (async () => {
    try {
      while (globalDatagramReaderRunning) {
        const { done, value: moqtObject } = await globalDatagramReader!.read();
        if (done) break;

        if (!moqtObject || !moqtObject.payload) continue;

        // Route to appropriate handler based on track name
        const trackName = moqtObject.fullTrackName?.toString() || '';

        // Try exact match first
        let handler = datagramHandlers.get(trackName);

        // If no exact match, try partial match (track might have different format)
        if (!handler) {
          for (const [registeredTrack, h] of datagramHandlers) {
            if (trackName.includes(registeredTrack) || registeredTrack.includes(trackName)) {
              handler = h;
              break;
            }
          }
        }

        if (handler) {
          handler(moqtObject);
        } else if (datagramHandlers.size > 0) {
          // If we have handlers but no match, send to first handler (single audio case)
          const firstHandler = datagramHandlers.values().next().value;
          if (firstHandler) firstHandler(moqtObject);
        }
      }
    } catch (err) {
      if (globalDatagramReaderRunning) {
        console.error('[moq-api] Global datagram reader error:', err);
      }
    } finally {
      globalDatagramReaderRunning = false;
      globalDatagramReader = null;
      console.log('[moq-api] Global datagram reader stopped');
    }
  })();
}

async function getMOQClient(): Promise<MOQtailClient> {
  if (!moqClient) {
    // Check WebTransport support before attempting connection
    if (typeof WebTransport === 'undefined') {
      throw new Error('WebTransport is not supported in this browser. Please enable WebTransport in chrome://flags/#webtransport-developer-mode');
    }

    //console.log('[moq-api] Connecting to MOQ relay at', MOQ_RELAY_URL);

    try {
      moqClient = await MOQtailClient.new({
        url: MOQ_RELAY_URL,
        supportedVersions: SUPPORTED_VERSIONS,
        dataStreamTimeoutMs: 10000,
        controlStreamTimeoutMs: 5000,
        callbacks: {
          //onMessageSent: (msg: ControlMessage) => console.log('[moq-api] MOQ sent:', msg.constructor.name),
          //onMessageReceived: (msg: ControlMessage) => console.log('[moq-api] MOQ received:', msg.constructor.name),
          onSessionTerminated: (reason?: unknown) => console.warn('[moq-api] MOQ session terminated:', reason)
        }
      });

      // If you want to set an early discard policy, you can do it 
      // here before any fetch/subscribe calls
      // The following is an example that discards subgroups
      // that are not received within 1 second starting
      // from the first received object in that subgroup
      // moqClient.setEarlyDiscardPolicy( { subgroupReceiveTimeout: 1000 } );

      //console.log('[moq-api] Connected to MOQ relay successfully');
    } catch (error) {
      console.error('[moq-api] Failed to connect to MOQ relay:', error);
      throw new Error(`MOQ connection failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return moqClient;
}

// Get the active MOQ client instance (or null if not connected)
export function getActiveMoqClient(): MOQtailClient | null {
  return moqClient;
}

export async function fetchRangeStreamingWithMOQ(
  fullTrackName: FullTrackName,
  startGroupId: number,
  startObjectId: number,
  endGroupId: number,
  endObjectId: number,
  onChunk: (payload: Uint8Array, loc: { group: number; object: number }) => void,
): Promise<void> {
  console.log('[moq-api] Streaming MOQ fetch request:', {
    fullTrackName,
    startGroupId,
    startObjectId,
    endGroupId,
    endObjectId,
  });
  const client = await getMOQClient();

  // const namespace = Tuple.fromUtf8Path("moqtail");
  // const fullTrackName = FullTrackName.tryNew(namespace, "demo");
  const startLocation = new Location(
    BigInt(startGroupId),
    BigInt(startObjectId),
  );
  const endLocation = new Location(
    BigInt(endGroupId),
    BigInt(endObjectId),
  );

  const res = await client.fetch({
    priority: 1,
    groupOrder: GroupOrder.Original,
    typeAndProps: {
      type: FetchType.StandAlone,
      props: {
        fullTrackName: fullTrackName,
        startLocation,
        endLocation,
      },
    },
  });

  if (res instanceof FetchError) {
    throw new Error(
      `MOQ fetch failed: ${res.errorCode} - ${res.reasonPhrase.phrase}`,
    );
  }

  const reader = res.stream.getReader();

  try {
    while (true) {
      const { done, value: moqtObject } = await reader.read();
      if (done) break;
      if (moqtObject && moqtObject.payload) {
        onChunk(
          new Uint8Array(moqtObject.payload),
          {
            group: Number(moqtObject.location.group),
            object: Number(moqtObject.location.object),
          }
        );
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function fetchRangeBytesWithMOQ(
  fullTrackName: FullTrackName,
  startLocation: Location,
  endLocation: Location,
): Promise<Uint8Array> {
  const client = await getMOQClient();

  console.log(
    `[moq-api] Sending MOQ fetch request: ${startLocation.group}:${startLocation.object} -> ${endLocation.group}:${endLocation.object}`,
  );

  const res = await client.fetch({
    priority: 1,
    groupOrder: GroupOrder.Original,
    typeAndProps: {
      type: FetchType.StandAlone,
      props: {
        fullTrackName,
        startLocation,
        endLocation,
      },
    },
  });

  if (res instanceof FetchError) {
    throw new Error(
      `MOQ fetch failed: ${res.errorCode} - ${res.reasonPhrase.phrase}`,
    );
  }

  //console.log('[moq-api] MOQ fetch started, reading stream...');
  const reader = res.stream.getReader();
  const chunks: Uint8Array[] = [];

  try {
    while (true) {
      const { done, value: moqtObject } = await reader.read();
      if (done) {
        //console.log('[moq-api] MOQ fetch stream completed');
        break;
      }
      if (moqtObject && moqtObject.payload) {
        // console.warn(
        //   `[moq-api] Received MOQ object: group=${moqtObject.location.group}, object=${moqtObject.location.object}`
        // );
        chunks.push(new Uint8Array(moqtObject.payload));
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 0) {
    throw new Error("No data received from MOQ fetch");
  }

  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.length;
  }

  console.warn(
    `[moq-api] MOQ fetch completed: ${chunks.length} objects, ${totalLength} bytes total`
  );

  return combined;
}

export const requestInitWithMOQ = async (fullTrackName: FullTrackName): Promise<Uint8Array> => {
  console.log('[moq-api] Requesting MOQ init segment for', fullTrackName);
  try {
    const initStart = new Location(0n, 0n);
    const initEnd = new Location(0n, 0n);

    //console.log('[moq-api] Requesting MOQ init segment (0:0 -> 0:0)');
    return await fetchRangeBytesWithMOQ(fullTrackName, initStart, initEnd);
  } catch (error) {
    //console.error('[moq-api] MOQ init fetch error:', error);
    if (
      error instanceof Error &&
      (error.message.includes("connection") ||
        error.message.includes("transport") ||
        error.message.includes("WebTransport"))
    ) {
      moqClient = null;
    }
    throw error;
  }
};

export const requestFragmentRangeBodyWithMOQ = async (
  fullTrackName: FullTrackName,
  range: FragmentRange,
): Promise<Uint8Array> => {
  const { startGroupId, startObjectId, endGroupId, endObjectId } = range;

  console.log('[moq-api] Requesting MOQ fragment body for range:', range);

  if (
    startGroupId > endGroupId ||
    (startGroupId === endGroupId && startObjectId > endObjectId)
  ) {
    throw new Error("Start range cannot be greater than end range");
  }

  console.warn('[moq-api] Requesting MOQ fragment body for range:', range);

  try {
    const startLocation = new Location(
      BigInt(startGroupId),
      BigInt(startObjectId),
    );
    const endLocation = new Location(BigInt(endGroupId), BigInt(endObjectId));

    return await fetchRangeBytesWithMOQ(
      fullTrackName,
      startLocation,
      endLocation,
    );
  } catch (error) {
    console.error('[moq-api] MOQ fragment body fetch error:', error);
    if (
      error instanceof Error &&
      (error.message.includes("connection") ||
        error.message.includes("transport") ||
        error.message.includes("WebTransport"))
    ) {
      moqClient = null;
    }
    throw error;
  }
};

export const unsubscribeAll = async (): Promise<void> => {
  console.log('[moq-api] Unsubscribe all called');
  if (!moqClient) return;

  console.log(`[moq-api] Unsubscribing from all ${activeSubscriptionIds.size} active tracks...`);

  const promises = Array.from(activeSubscriptionIds).map(async (id) => {
    try {
      await moqClient?.unsubscribe(id);
    } catch (e) {
      console.warn(`[moq-api] Failed to unsub ID ${id} (might be already closed)`);
    }
  });

  await Promise.all(promises);
  activeSubscriptionIds.clear();
  console.log('[moq-api] All subscriptions cleared.');
};

export const watchRoomNamespace = async (
  roomId: string,
  onTrackDiscovered: (userId: string, trackType: 'video' | 'audio' | 'text', trackNameStr: string, stream?: ReadableStream<MoqtObject>) => boolean,
  onTrackEnded: (userId: string, trackType: 'video' | 'audio' | 'text') => void
): Promise<() => void> => {
  const client = await getMOQClient();
  const namespaceStr = `watchparty/${roomId}`;

  console.log(`[moq-api] Initiating watchRoomNamespace for: ${namespaceStr}`);

  client.onPeerPublish = async (msg, stream) => {
    // 1. Decode the track name directly from the new FullTrackName object
    const nameRaw = msg.fullTrackName.name;
    const decodedName = typeof nameRaw === 'string'
      ? nameRaw
      : new TextDecoder().decode(nameRaw);

    // 2. Combine the namespace path and the decoded track name
    const namespacePath = msg.fullTrackName.namespace.toUtf8Path();
    const trackNameStr = `${namespacePath}/${decodedName}`;

    inboundTrackMap.set(msg.requestId, trackNameStr);

    // 3. Remove leading slash if it exists so parts[0] is 'watchparty'
    const cleanPath = trackNameStr.startsWith('/') ? trackNameStr.slice(1) : trackNameStr;
    const parts = cleanPath.split('/');

    // 4. Now the indices match your logic
    if (parts.length >= 4 && parts[0] === 'watchparty' && parts[1] === roomId) {
      const userId = parts[2];
      const trackType = parts[3] as 'video' | 'audio' | 'text';

      console.log(`[moq-api] Discovered track via Publish: ${cleanPath}`);
      const shouldAccept = onTrackDiscovered(userId, trackType, cleanPath, stream);
      
      if (!shouldAccept) {
        console.log(`[moq-api] Rejecting pushed track (Local/Ignored): ${cleanPath}`);
        
        const publishError = new PublishError(msg.requestId, 4, new ReasonPhrase("Uninterested") );
        await client.controlStream.send(publishError);
        
        let localId: bigint | undefined;
        for (const [key, value] of client.subscriptionAliasMap.entries()) {
            if (value === msg.trackAlias) localId = key;
        }
        if (localId !== undefined) {
             client.requestIdMap.removeMappingByRequestId(localId);
             client.subscriptionAliasMap.delete(localId);
        }
        client.aliasFullTrackNameMap.delete(msg.trackAlias);
        client.subscriptions.delete(msg.trackAlias);
        
        return; 
      }

      inboundTrackMap.set(msg.requestId, cleanPath);
      
      if (trackType === 'video' || trackType === 'text' || trackType === 'audio') {
        console.log(`[moq-api] Accepting pushed ${trackType} track: ${cleanPath}`);
        
        // 3. NOW we send PublishOk, because the App explicitly consented!
        const publishOk = new PublishOk(msg.requestId, 1, 255, GroupOrder.Ascending, FilterType.NextGroupStart, undefined, undefined, []);
        await client.controlStream.send(publishOk);
      }
    } else {
      console.warn(`[moq-api] Received unrelated PUBLISH: ${cleanPath}`);
    }

  };

client.onPeerPublishDone = async (msg) => {
    try {
      const trackNameStr = inboundTrackMap.get(msg.requestId);
      if (!trackNameStr) return;
      
      inboundTrackMap.delete(msg.requestId);
      
      const cleanPath = trackNameStr.startsWith('/') ? trackNameStr.slice(1) : trackNameStr;
      const parts = cleanPath.split('/');
      
      if (parts.length >= 4 && parts[0] === 'watchparty' && parts[1] === roomId) {
        const userId = parts[2];
        const trackType = parts[3] as 'video' | 'audio' | 'text';
        
        console.log(`[moq-api] Received PUBLISH_DONE for: ${cleanPath}`);
        onTrackEnded(userId, trackType);
        
        try {
            client.requestIdMap.removeMappingByRequestId(msg.requestId);
            const alias = client.subscriptionAliasMap.get(msg.requestId);
            if (alias !== undefined) {
                client.subscriptions.delete(alias);
                client.subscriptionAliasMap.delete(msg.requestId);
            }
        } catch (libErr) {
            console.debug("[moq-api] Ignored library map cleanup error:", libErr);
        }
      }
    } catch (e) {
      console.warn(`[moq-api] Unmapped PublishDone received for ID ${msg.requestId}`, e);
    }
  };

  const prefix = Tuple.fromUtf8Path(namespaceStr);

  try {
    // Add a 5-second timeout safeguard
    await Promise.race([
      client.subscribeNamespace(prefix),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout waiting for SubscribeNamespaceOk")), 5000))
    ]);
    console.log(`[moq-api] Successfully subscribed to namespace: ${namespaceStr}`);
  } catch (error) {
    // We log the error but don't throw, as the relay might be sending PUBLISH even without an OK
    console.error(`[moq-api] ❌ Namespace subscription status:`, error);
  }

  return () => {
    client.onPeerPublish = undefined;
    console.log(`[moq-api] Stopped watching namespace: ${namespaceStr}`);
  };
};

export const subscribeToTrack = async (fullTrackName: FullTrackName, callback: ((data: Uint8Array<ArrayBufferLike>) => void) | undefined = undefined): Promise<void> => {
  console.log('[moq-api] Subscribing to demo track:', fullTrackName);
  const client = await getMOQClient();
  try {
    const res = await client.subscribe({
      fullTrackName,
      priority: 1,
      groupOrder: GroupOrder.Original,
      forward: callback !== undefined,
      filterType: FilterType.NextGroupStart,
    });

    if (res instanceof SubscribeError) {
      console.error('[moq-api] Subscribe refused:', JSON.stringify(res.errorReason));
      // alert('Subscribe refused: ' + JSON.stringify(res.errorReason));
      return;
    }

    console.log('[moq-api] Subscribe successful, reading stream...');
    const reader = res.stream.getReader();

    (async () => {
      try {
        while (true) {
          // console.log('[moq-api] Waiting for subscribed object...');
          const { value, done } = await reader.read();
          if (value && value.payload && callback) {
            // console.log('[moq-api] Received subscribed object, size:', value.payload.byteLength);
            callback(value.payload);
          }
          if (done) {
            //console.log('[moq-api] Subscription stream completed');
            break;
          }
          //console.log('[moq-api] Received subscribed object:', value);
        }
      } catch (err) {
        console.error('[moq-api] Error reading subscription stream:', err);
      } finally {
        reader.releaseLock();
      }
    })();
  } catch (e) {
    console.error('[moq-api] Subscribe failed:', e);
    throw e;
  }
}

function isConfigChanged(oldConfig: Uint8Array | null, newConfig: Uint8Array): boolean {
  if (!oldConfig) return true;
  if (oldConfig.length !== newConfig.length) return true;
  for (let i = 0; i < oldConfig.length; i++) {
    if (oldConfig[i] !== newConfig[i]) return true;
  }
  return false;
}

export const subscribeToPeer = async (
  trackNameStr: string,
  canvas: HTMLCanvasElement,
  onTelemetry?: (data: TelemetryData) => void
): Promise<() => void> => {
  const client = await getMOQClient();
  let stop = false;
  let subscriptionRequestId: bigint | undefined; // Store the ID
  // 1. Parse the track name string (e.g. "moqtail/room-1/user-x/video")
  // We assume the last part is the track name, the rest is namespace
  const parts = trackNameStr.split('/');
  const trackName = parts.pop() || '';
  const namespaceStr = parts.join('/');
  
  // Telemetry tracking
  let lastTelemetryTime = performance.now();
  let bytesSinceLastTelemetry = 0;
  console.log('[moq-api] subscribeToPeer | Subscribing to peer track:', trackNameStr, trackName, namespaceStr);

  const namespace = Tuple.fromUtf8Path(namespaceStr);
  const fullTrackName = FullTrackName.tryNew(namespace, trackName);

  console.log('[moq-api] subscribeToPeer | Subscribing to peer:', fullTrackName.toString());

  // 2. Setup VideoDecoder (WebCodecs)
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('subscribeToPeer | Could not get canvas context');

  try {
    // delay for 300ms
    await new Promise(resolve => setTimeout(resolve, 300));
    const res = await client.subscribe({
      fullTrackName,
      priority: 64,
      groupOrder: GroupOrder.Original,
      forward: true,
      filterType: FilterType.NextGroupStart, // Start from latest group (live)
    });

    if (res instanceof SubscribeError) {
      throw new Error(`Subscribe refused: ${res}`);
    }

    subscriptionRequestId = res.requestId;

    activeSubscriptionIds.add(subscriptionRequestId);

    const reader = res.stream.getReader();

    let activeConfig: Uint8Array | null = null; // Store the current config

    // 3. Read Loop
    let decoder: VideoDecoder | undefined;
    (async () => {
      try {
        let reinit_decoder = false;
        decoder = new VideoDecoder({
          output: (frame) => {
            // Resize canvas to match frame dimensions if needed
            if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
              canvas.width = frame.displayWidth;
              canvas.height = frame.displayHeight;
            }
            ctx.drawImage(frame, 0, 0);
            frame.close();
          },
          error: (e) => {
            reinit_decoder = true;
            console.error('[moq-api] subscribeToPeer | Decoder error for track', trackNameStr, e)
          }
        });

        while (!stop) {
          if (reinit_decoder) {
            console.warn('[moq-api] subscribeToPeer | Reinitializing VideoDecoder for track', trackNameStr);
            decoder = new VideoDecoder({
              output: (frame) => {
                // Resize canvas to match frame dimensions if needed
                if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
                  canvas.width = frame.displayWidth;
                  canvas.height = frame.displayHeight;
                }
                ctx.drawImage(frame, 0, 0);
                frame.close();
              },
              error: (e) => {
                reinit_decoder = true;
                console.error('[moq-api] subscribeToPeer | Decoder error for track', trackNameStr, e)
              }
            });
          }

          const { done, value: moqtObject } = await reader.read();
          if (done) {
            console.log('[moq-api] subscribeToPeer | Peer stream completed');
            break;
          }
          if (moqtObject && moqtObject.payload) {

            const headers = ExtensionHeaders.fromKeyValuePairs(moqtObject.extensionHeaders ?? []);

            const configHeader = headers.find((h) => ExtensionHeader.isVideoConfig(h));
            const isKey = headers.some((h) => ExtensionHeader.isVideoFrameMarking(h) && h.value === 1n);
            const timestampHeader = headers.find((ts) => ExtensionHeader.isCaptureTimestamp(ts));

            let chunkTimestamp = 0;

            if (timestampHeader && timestampHeader.timestamp != null) {
              // Convert BigInt to Number and ms to microseconds (x1000) for WebCodecs standard
              chunkTimestamp = Number(timestampHeader.timestamp) * 1000;
            } else {
              // Fallback: If header is missing, use old calculation (less accurate but prevents crash)
              chunkTimestamp = Number(moqtObject.location.group) * 1000000 + Number(moqtObject.location.object) * 33000;
            }

            // 3. Configure Decoder if we found the config
            if (configHeader?.config) {
              // Only reconfigure if the bytes are actually different
              if (isConfigChanged(activeConfig, configHeader.config) || reinit_decoder) {
                console.log('[moq-api] subscribeToPeer | New Video Config detected. Configuring Decoder...');

                decoder.configure({
                  codec: 'avc1.42001f',
                  description: configHeader.config,
                  optimizeForLatency: true,
                });

                activeConfig = configHeader.config; // Update our record
                reinit_decoder = false;
              }
            }

            if (decoder.state === "configured") {
              const chunk = new EncodedVideoChunk({
                // Use the Frame Marking header to identify keyframes accurately
                type: isKey ? 'key' : 'delta',
                timestamp: chunkTimestamp,
                data: new Uint8Array(moqtObject.payload),
              });

              try {
                decoder.decode(chunk);
                
                // Emit telemetry
                bytesSinceLastTelemetry += moqtObject.payload.length;
                const now = performance.now();
                if (now - lastTelemetryTime >= 1000 && onTelemetry) {
                  // timestampHeader.timestamp is Unix epoch ms, so use Date.now() for latency
                  const latency = timestampHeader?.timestamp 
                    ? Date.now() - Number(timestampHeader.timestamp) 
                    : 0;
                  onTelemetry({
                    type: 'video',
                    latency: latency,
                    throughput: bytesSinceLastTelemetry * 8 / 1000, // Kbps
                  });
                  bytesSinceLastTelemetry = 0;
                  lastTelemetryTime = now;
                }
              } catch (e) {
                console.warn('[moq-api] subscribeToPeer | Decode error (skipping frame):', e);
              }
            } else {
              console.log("subscribeToPeer | waiting for configuration")
            }
          }
        }
      } catch (err) {
        console.error('[moq-api] subscribeToPeer | Error reading peer stream:', err);
      } finally {
        reader.releaseLock();
      }
    })();

    // Return a cleanup function
    return () => {
    stop = true;
    if (decoder?.state === 'configured') {
      decoder!.flush().then(() => {
        if (decoder!.state !== 'closed') decoder!.close();
      }).catch(() => {
        if (decoder!.state !== 'closed') decoder!.close();
      });
    } else if (decoder?.state !== 'closed') {
      decoder!.close();
    }
    
    console.log(`[moq-api] subscribeToPeer | Cleaning up peer subscription for: ${fullTrackName.name}`);
    console.log(`[moq-api] subscribeToPeer | Unsubscribing from ID ${res.requestId}`);
    
    // 1. Trigger the async unsubscribe (it yields immediately to the network)
    client.unsubscribe(res.requestId).catch(e => console.error(e));
    
    try {
      client.requestIdMap.removeMappingByRequestId(res.requestId);
    } catch (e) {
      console.debug("[moq-api] Ignored map cleanup error");
    }
  };

  } catch (e) {
    console.error('[moq-api] subscribeToPeer | Subscribe failed:', e);
    throw e;
  }
};

export const subscribeToChat = async (
  trackNameStr: string,
  onMessage: (text: string) => void
): Promise<() => void> => {
  const client = await getMOQClient();
  let stop = false;
  let subscriptionRequestId: bigint | undefined;
  const parts = trackNameStr.split('/');
  const trackName = parts.pop() || '';
  const namespaceStr = parts.join('/');

  const namespace = Tuple.fromUtf8Path(namespaceStr);
  const fullTrackName = FullTrackName.tryNew(namespace, trackName);

  console.log('[moq-api] Subscribing to Chat:', trackNameStr, trackName, namespaceStr);

  try {
    const res = await client.subscribe({
      fullTrackName,
      priority: 16,
      groupOrder: GroupOrder.Original,
      filterType: FilterType.NextGroupStart, // Get latest messages
      forward: true,
    });

    if (res instanceof SubscribeError) {
      throw new Error(`Chat Subscribe refused: ${res.errorCode} - ${res.errorReason.phrase}`);
    }

    subscriptionRequestId = res.requestId;
    activeSubscriptionIds.add(subscriptionRequestId);
    const reader = res.stream.getReader();
    const textDecoder = new TextDecoder();

    (async () => {
      try {
        while (!stop) {
          const { done, value: moqtObject } = await reader.read();
          if (done) break;

          if (moqtObject && moqtObject.payload) {
            const text = textDecoder.decode(moqtObject.payload);
            onMessage(text);
          }
        }
      } catch (err) {
        console.error('[moq-api] Chat stream error:', err);
      } finally {
        reader.releaseLock();
      }
    })();

    return () => {
      console.log('[moq-api] Cleaning up chat subscription for:', trackNameStr);
      stop = true;
      if (subscriptionRequestId !== undefined) {
        client.unsubscribe(subscriptionRequestId).catch(() => { });
        activeSubscriptionIds.delete(subscriptionRequestId);
      }
    };

  } catch (e) {
    console.error('[moq-api] Chat subscribe failed:', e);
    throw e;
  }
};

export interface TelemetryData {
  type: 'video' | 'audio';
  latency: number;
  throughput: number;
}

export const subscribeToAudioDatagrams = async (
  trackNameStr: string,
  onTelemetry?: (data: TelemetryData) => void
): Promise<() => void> => {
  const client = await getMOQClient();
  let subscriptionRequestId: bigint | undefined;

  // Parse track name: "watchparty/room-1/user-x/audio"
  const parts = trackNameStr.split('/');
  const trackName = parts.pop() || '';
  const namespaceStr = parts.join('/');

  const namespace = Tuple.fromUtf8Path(namespaceStr);
  const fullTrackName = FullTrackName.tryNew(namespace, trackName);

  console.log('[moq-api] Subscribing to Audio Datagrams:  (Worker-based):', trackNameStr, trackName, namespaceStr);

  // Create decoder worker for off-main-thread decoding
  const worker = new DecoderWorker();

  // Initialize worker for audio-only mode
  worker.postMessage({
    type: 'init-audio-only',
    decoderConfig: { codec: 'opus', sampleRate: 48000, numberOfChannels: 1 }
  });

  // Setup AudioContext with AudioWorklet for smooth playback
  const audioContext = new AudioContext({ sampleRate: 48000 });

  // Resume AudioContext if suspended (required for user gesture)
  if (audioContext.state === 'suspended') {
    console.log('[moq-api] AudioContext suspended, resuming...');
    await audioContext.resume();
  }

  await audioContext.audioWorklet.addModule(PCMPlayerProcessorURL);
  const pcmPlayerNode = new AudioWorkletNode(audioContext, 'pcm-player-processor');
  pcmPlayerNode.connect(audioContext.destination);

  console.log('[moq-api] PCM Player AudioWorklet initialized, state:', audioContext.state);

  // Handle decoded audio from worker
  worker.onmessage = (event) => {
    if (event.data.type === 'audio') {
      // samples is already Float32Array (transferred from worker)
      pcmPlayerNode.port.postMessage(event.data.samples);
    } else if (event.data.type === 'audio-telemetry' && onTelemetry) {
      onTelemetry({
        type: 'audio',
        latency: event.data.latency,
        throughput: event.data.throughput,
      });
    }
  };

  let datagramCount = 0;

  // Register handler for this track's datagrams
  const handler: DatagramHandler = (moqtObject: MoqtObject) => {
    datagramCount++;

    const currentObjectId = Number(moqtObject.objectId ?? 0);
    if (datagramCount <= 10 || datagramCount % 100 === 0) {
      const firstBytes = Array.from(moqtObject.payload!.slice(0, 16)).map((b: number) => b.toString(16).padStart(2, '0')).join(' ');
      console.log(`[moq-api] Audio datagram #${datagramCount}, objId=${currentObjectId}, bytes:${firstBytes}`);
    }

    // Send to worker for decoding (off main thread!)
    const payloadCopy = new Uint8Array(moqtObject.payload!);

    worker.postMessage({
      type: 'moq-audio',
      payload: { payload: payloadCopy },
      extensions: moqtObject.extensionHeaders,
      serverTimestamp: performance.now(),
    }, [payloadCopy.buffer]);
  };

  try {
    // Register handler FIRST (before subscribe) so we don't miss any datagrams
    datagramHandlers.set(trackNameStr, handler);
    console.log(`[moq-api] Registered datagram handler for: ${trackNameStr}`);
    console.log(`[moq-api] Active handlers: ${Array.from(datagramHandlers.keys()).join(', ')}`);

    // Ensure global datagram reader is running
    await ensureGlobalDatagramReader(client);

    // Subscribe to the audio track (tells relay we want this track)
    const res = await client.subscribe({
      fullTrackName,
      priority: 32,
      groupOrder: GroupOrder.Original,
      filterType: FilterType.NextGroupStart,
      forward: true,
    });

    if (res instanceof SubscribeError) {
      datagramHandlers.delete(trackNameStr);
      throw new Error(`Audio Subscribe refused: ${res}`);
    }

    subscriptionRequestId = res.requestId;
    activeSubscriptionIds.add(subscriptionRequestId);
    console.log(`[moq-api] Audio subscription active, requestId: ${subscriptionRequestId}`);

    // Return cleanup function
    return () => {
      console.log(`[moq-api] Cleaning up audio subscription for: ${trackNameStr}`);

      // Remove handler first
      datagramHandlers.delete(trackNameStr);

      // Cleanup audio resources
      pcmPlayerNode.disconnect();
      worker.terminate();
      if (audioContext.state !== 'closed') audioContext.close();

      // Unsubscribe
      if (subscriptionRequestId !== undefined) {
        console.log(`[moq-api] Unsubscribing from audio ID ${subscriptionRequestId}`);
        activeSubscriptionIds.delete(subscriptionRequestId);
        client.unsubscribe(subscriptionRequestId).catch((e: unknown) =>
          console.warn('[moq-api] Audio unsubscribe failed:', e)
        );
      }
    };

  } catch (e) {
    console.error('[moq-api] Audio datagram subscribe failed:', e);
    datagramHandlers.delete(trackNameStr);
    worker.terminate();
    if (audioContext.state !== 'closed') audioContext.close();
    throw e;
  }
};

export const acceptAudioPublishDatagrams = async (
  trackNameStr: string,
  onTelemetry?: (data: TelemetryData) => void
): Promise<() => void> => {
  const client = await getMOQClient();

  console.log('[moq-api] Accepting Audio Datagrams locally (No Subscribe):', trackNameStr);

  // Initialize worker for audio-only mode
  const worker = new DecoderWorker();
  worker.postMessage({
    type: 'init-audio-only',
    decoderConfig: { codec: 'opus', sampleRate: 48000, numberOfChannels: 1 }
  });

  // Setup AudioContext with AudioWorklet
  const audioContext = new AudioContext({ sampleRate: 48000 });
  console.log(`[Audio Debug] 🔊 AudioContext initial state: ${audioContext.state}`);
  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  await audioContext.audioWorklet.addModule(PCMPlayerProcessorURL);
  const pcmPlayerNode = new AudioWorkletNode(audioContext, 'pcm-player-processor');
  pcmPlayerNode.connect(audioContext.destination);
  let decodedFramesCount = 0;
  worker.onmessage = (event) => {
    if (event.data.type === 'audio') {
      decodedFramesCount++;
      if (decodedFramesCount % 50 === 0) {
        // --- WORKER RETURN LOG ---
        console.log(`[Audio Debug] 🎹 Worker successfully decoded frame #${decodedFramesCount}. Sending to speakers!`);
      }
      pcmPlayerNode.port.postMessage(event.data.samples);
    } else if (event.data.type === 'error') {
      console.error(`[Audio Debug] ❌ Worker decoding error:`, event.data.error);
    }
  };

  let datagramCount = 0;

  // Register handler for this track's datagrams
  const handler: DatagramHandler = (moqtObject: MoqtObject) => {
    datagramCount++;
    if (datagramCount <= 10 || datagramCount % 100 === 0) {
      console.log(`[moq-api] Received audio datagram #${datagramCount}`);
    }

    const payloadCopy = new Uint8Array(moqtObject.payload!);

    if (onTelemetry) {
      const headers = ExtensionHeaders.fromKeyValuePairs(moqtObject.extensionHeaders ?? []);
      const timestampHeader = headers.find((ts) => ExtensionHeader.isCaptureTimestamp(ts));
      
      if (timestampHeader && timestampHeader.timestamp != null) {
        const _captureTime = Number(timestampHeader.timestamp);
        const latency = Math.max(0, Date.now() - _captureTime);
        
        onTelemetry({
          type: 'audio',
          latency: latency,
          throughput: payloadCopy.byteLength
        });
      }
    }

    worker.postMessage({
      type: 'moq-audio',
      payload: { payload: payloadCopy },
      extensions: moqtObject.extensionHeaders,
      serverTimestamp: performance.now(),
    }, [payloadCopy.buffer]);
  };

  try {
    datagramHandlers.set(trackNameStr, handler);

    await ensureGlobalDatagramReader(client);
    return () => {
      console.log(`[moq-api] Cleaning up audio datagram handler for: ${trackNameStr}`);
      datagramHandlers.delete(trackNameStr);
      pcmPlayerNode.disconnect();
      worker.terminate();
      if (audioContext.state !== 'closed') audioContext.close();
    };

  } catch (e) {
    console.error('[moq-api] Audio datagram setup failed:', e);
    datagramHandlers.delete(trackNameStr);
    worker.terminate();
    if (audioContext.state !== 'closed') audioContext.close();
    throw e;
  }
};

export const disconnectMOQ = async (): Promise<void> => {
  if (moqClient) {
    //console.log('[moq-api] Disconnecting MOQ client');
    await moqClient.disconnect();
    moqClient = null;
  }
};

export const getLiveTrackInitData = (): Uint8Array<ArrayBufferLike> => {
  const init_data = 'AAAAHGZ0eXBpc282AAACAGlzbzZjbWZjbXA0MQAABSdtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAAAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACJ3RyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAFAAAAAtAAAAAAADBlZHRzAAAAKGVsc3QAAAAAAAAAAgAAAFD/////AAEAAAAAAAAAAAAAAAEAAAAAAZNtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAV+QAAAAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAE+bWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAA/nN0YmwAAACyc3RzZAAAAAAAAAABAAAAomF2YzEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAFAALQAEgAAABIAAAAAAAAAAEVTGF2YzYyLjExLjEwMCBsaWJ4MjY0AAAAAAAAAAAAAAAY//8AAAA4YXZjQwFCwB7/4QAhZ0LAHtsBQBboQAAAAwBAAAAMuJAAPQkAB6E4qKAeLF3AAQAEaMqMsgAAABRidHJ0AAHoSAAehIAAHoSAAAAAEHN0dHMAAAAAAAAAAAAAABBzdHNjAAAAAAAAAAAAAAAUc3RzegAAAAAAAAAAAAAAAAAAABBzdGNvAAAAAAAAAAAAAAHjdHJhawAAAFx0a2hkAAAAAwAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAABAQAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAJGVkdHMAAAAcZWxzdAAAAAAAAAABAAAAAAAABAAAAQAAAAABW21kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAAu4AAAAAAVcQAAAAAAC1oZGxyAAAAAAAAAABzb3VuAAAAAAAAAAAAAAAAU291bmRIYW5kbGVyAAAAAQZtaW5mAAAAEHNtaGQAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAMpzdGJsAAAAfnN0c2QAAAAAAAAAAQAAAG5tcDRhAAAAAAAAAAEAAAAAAAAAAAACABAAAAAAu4AAAAAAADZlc2RzAAAAAAOAgIAlAAIABICAgBdAFQAAAAAB9AAAAfQABYCAgAURkFblAAaAgIABAgAAABRidHJ0AAAAAAAB9AAAAfQAAAAAEHN0dHMAAAAAAAAAAAAAABBzdHNjAAAAAAAAAAAAAAAUc3RzegAAAAAAAAAAAAAAAAAAABBzdGNvAAAAAAAAAAAAAABIbXZleAAAACB0cmV4AAAAAAAAAAEAAAABAAAAAAAAAAAAAAAAAAAAIHRyZXgAAAAAAAAAAgAAAAEAAAAAAAAAAAAAAAAAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYyLjMuMTAw';
  const segment_buffer = new Uint8Array(
    atob(init_data)
      .split('')
      .map(c => c.charCodeAt(0)),
  );
  return segment_buffer;
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    disconnectMOQ().catch((e) => console.error('[moq-api] error in disconnectMOQ', e));
  });
}

export const decodeVideoStream = (
  stream: ReadableStream<MoqtObject>,
  canvas: HTMLCanvasElement,
  trackNameStr: string,
  onTelemetry?: (data: TelemetryData) => void
): () => void => {
  let stop = false;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not get canvas context');

  const reader = stream.getReader();
  let activeConfig: Uint8Array | null = null;

  let reinit_decoder = false;

  const initDecoder = () => {
    return new VideoDecoder({
      output: (frame) => {
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
          canvas.width = frame.displayWidth;
          canvas.height = frame.displayHeight;
        }
        ctx.drawImage(frame, 0, 0);
        frame.close();
      },
      error: (e) => {
        reinit_decoder = true;
        console.error('[moq-api] Decoder error for track', trackNameStr, e);
      }
    });
  };

  let decoder = initDecoder();

  (async () => {
    try {
      while (!stop) {
        if (reinit_decoder) {
          console.warn('[moq-api] Reinitializing VideoDecoder for', trackNameStr);
          decoder = initDecoder();
          reinit_decoder = false;
        }

        const { done, value: moqtObject } = await reader.read();
        if (done) break;

        if (moqtObject && moqtObject.payload) {
          const headers = ExtensionHeaders.fromKeyValuePairs(moqtObject.extensionHeaders ?? []);
          const configHeader = headers.find((h) => ExtensionHeader.isVideoConfig(h));
          const isKey = headers.some((h) => ExtensionHeader.isVideoFrameMarking(h) && h.value === 1n);
          const timestampHeader = headers.find((ts) => ExtensionHeader.isCaptureTimestamp(ts));

          if (onTelemetry && timestampHeader && timestampHeader.timestamp != null) {
            const captureTime = Number(timestampHeader.timestamp);
            const latency = Math.max(0, Date.now() - captureTime);
            
            onTelemetry({
              type: 'video',
              latency: latency,
              throughput: moqtObject.payload.byteLength // Send bytes per frame
            });
          }

          let chunkTimestamp = 0;
          if (timestampHeader && timestampHeader.timestamp != null) {
            chunkTimestamp = Number(timestampHeader.timestamp) * 1000;
          } else {
            chunkTimestamp = Number(moqtObject.location.group) * 1000000 + Number(moqtObject.location.object) * 33000;
          }

          if (configHeader?.config) {
            if (isConfigChanged(activeConfig, configHeader.config) || reinit_decoder) {
              decoder.configure({
                codec: 'avc1.42001f',
                description: configHeader.config,
                optimizeForLatency: true,
              });
              activeConfig = configHeader.config;
              reinit_decoder = false;
            }
          }

          if (decoder.state === "configured") {
            const chunk = new EncodedVideoChunk({
              type: isKey ? 'key' : 'delta',
              timestamp: chunkTimestamp,
              data: new Uint8Array(moqtObject.payload),
            });
            try {
              decoder.decode(chunk);
            } catch (e) {
              console.warn('[moq-api] Decode error (skipping frame):', e);
            }
          }
        }
      }
    } catch (err) {
      console.error('[moq-api] Error reading peer stream:', err);
    } finally {
      reader.releaseLock();
    }
  })();

  return () => {
    stop = true;
    if (decoder.state === 'configured') {
      decoder.flush().then(() => {
        if (decoder.state !== 'closed') decoder.close();
      }).catch(() => {
        if (decoder.state !== 'closed') decoder.close();
      });
    } else if (decoder.state !== 'closed') {
      decoder.close();
    }
  };
};