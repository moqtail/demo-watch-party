/**
 * Copyright 2025 The MOQtail Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useEffect, useState, useRef, useCallback, useMemo } from 'react'
import { Mic, MicOff, Video, VideoOff, PhoneOff, MessageSquare, Maximize2, Info } from 'lucide-react'
import type { RequestState, UserRole, SyncConfig, RoomStateMessage, RoomInfo, ServerConfig, ErrorMessage, AppSettings, Participant, MediaStateUpdateMessage } from '../types'
import {
  disconnectMOQ,
  subscribeToTrack,
  requestInitWithMOQ,
  requestFragmentRangeBodyWithMOQ,
  fetchRangeStreamingWithMOQ,
  subscribeToPeer,
  subscribeToAudioDatagrams,
  unsubscribeAll,
  getLiveTrackInitData,
  watchRoomNamespace,
  decodeVideoStream,
  acceptAudioPublishDatagrams,
} from '../moq-api'
import { SyncPlayService } from '../services/SyncPlayService'
import { useSyncPlayback } from '../hooks/useSyncPlayback'
import { RoomControls } from '../components/RoomControls'
import { SyncStatusIndicator } from '../components/SyncStatusIndicator'
import Chat from '../components/Chat'
import MSEBuffer from '../components/mseBuffer';
import {
  generateTrackName,
  startVideoPublisher,
  startAudioPublisher,
  getUserMediaStream,
  stopMediaStream,
  connectToRelayForPublishing,
  disconnectPublisher,
  initializePublisherSession,
  sendChatMessage,
  getPublisherClient,
  startVideoPublishing,
  stopVideoPublishing,
} from '../hooks/useWebcamPublisher'
import '../MP4Requester.css'
import './App.css'

import {
  Tuple,
  FullTrackName
} from 'moqtail-ts/model'

import { KeyedPromiseQueue } from '../util/promiseQueue'

const MSE_MIME = 'video/mp4; codecs="avc1.64001F, mp4a.40.2"'
const MSE_MIME_LIVE = 'video/mp4; codecs="avc1.42C01E, mp4a.40.2"'
//const MSE_MIME_LIVE = 'video/mp4; codecs="avc1.42C01E"'

const DEFAULT_SYNC_CONFIG: SyncConfig = {
  // Threshold 1 (Stay -> Pace): Default 50ms
  deadzoneSeconds: 0.2,
  // Threshold 2 (Pace -> Skip): Default from settings
  skipThresholdSeconds: 1,
  // Pacing Rate: Default 20%
  pacingRate: 0.1,
  leaderBroadcastIntervalMs: window.appSettings.leaderBroadcastIntervalMs,
  wsUrl: window.appSettings.wsUrl,
  wsReconnectDelayMs: window.appSettings.wsReconnectDelayMs,
};

function App() {
  const [settings] = useState<AppSettings>(window.appSettings)

  const [syncConfig, setSyncConfig] = useState<SyncConfig>(DEFAULT_SYNC_CONFIG)

  const [requestState, setRequestState] = useState<RequestState>({
    isLoading: false,
    error: null,
  })

  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const [relaySubscribed, setRelaySubscribed] = useState(false)
  const hasAutoSubscribedRef = useRef(false)

  const [mainTrackName, setMainTrackName] = useState<FullTrackName | null>(null)

  const isLive = useMemo(() => {
    return mainTrackName?.namespace.fields[0].toUtf8().includes('live') ?? false
  }, [mainTrackName])

  // Track which peers we are currently subscribed to
  const subscriptionsRef = useRef<Set<string>>(new Set());

  // Track cleanup functions (to stop decoders when users leave/turn off cam)
  const subscriptionCleanupsRef = useRef<Record<string, () => void>>({});

  // Track audio subscription cleanup functions
  const audioSubscriptionCleanupsRef = useRef<Record<string, () => void>>({});

  // Initialize the canvas map (you were using this but didn't define it)
  const remoteCanvasRefs = useRef<Record<string, HTMLCanvasElement | null>>({});

  const publisherSessionInitialized = useRef(false);

  const subscriberOperationQueues = useRef<Record<string, Promise<void>>>({});
  const roomStateRef = useRef<RoomStateMessage | null>(null);

  const toggleQueue = useRef(new KeyedPromiseQueue());
  const localActionQueue = useRef(new KeyedPromiseQueue());

  // State for chat
  const [isChatOpen, setIsChatOpen] = useState(true);
  const [_chatMessage, setChatMessage] = useState('');
  const [chatHistory, setChatHistory] = useState<{ sender: string, text: string, time: string }[]>([]);

  // Ref to track active chat subscriptions so we don't duplicate them
  const chatSubscriptionsRef = useRef<Set<string>>(new Set());

  // State for header hover
  const [isHeaderHovered, setIsHeaderHovered] = useState(false);

  // Routing state
  const [currentPage, setCurrentPage] = useState<'lobby' | 'room'>('lobby')
  const [currentRoomId, setCurrentRoomId] = useState<string | null>(null)

  const [rooms, setRooms] = useState<RoomInfo[]>([])
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null)

  const [syncService, setSyncService] = useState<SyncPlayService | null>(null)
  const [userRole, setUserRole] = useState<UserRole | null>(null)
  const [roomState, setRoomState] = useState<RoomStateMessage | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const [isWsConnected, setIsWsConnected] = useState(false) // Track WebSocket connection status
  const initialPlaybackStateRef = useRef<{ timestamp: number; isPlaying: boolean } | null>(null)


  useEffect(() => {
    roomStateRef.current = roomState;
  }, [roomState]);

  // Playback info display
  const [currentTime, setCurrentTime] = useState(0)
  const [currentGroup, setCurrentGroup] = useState(0)
  const [currentObject, setCurrentObject] = useState(0)

  // MSE-related refs
  const mediaSourceRef = useRef<MediaSource | null>(null)
  const sourceBufferRef = useRef<SourceBuffer | null>(null)
  const appendQueueRef = useRef<Uint8Array[]>([])
  const appendingRef = useRef(false)
  const streamingRef = useRef(false)
  const nextGroupRef = useRef<number>(1)

  // Buffer management
  const bufferedRangesRef = useRef<Set<number>>(new Set()) // Track which groups are buffered
  const isSeeking = useRef(false)
  const hasJumpedAheadRef = useRef(false) // Track if follower has jumped to leader's position

  // For followers: track leader's position
  const leaderPositionRef = useRef<{ time: number; group: number } | null>(null)

  // For followers: track independent playback mode
  const [isIndependentMode, setIsIndependentMode] = useState(false)

  // Toggle for playback info overlay
  const [showPlaybackInfo, setShowPlaybackInfo] = useState(false)

  // Toggle for volume control hover
  const [showVolumeControl, setShowVolumeControl] = useState(false)

  // Track volume level for display
  const [volume, setVolume] = useState(100)

  // WebTransport support detection
  const [isWebTransportSupported, setIsWebTransportSupported] = useState<boolean>(true)

  // ============ PARTICIPANT / WEBCAM STATE ============
  const [participants, setParticipants] = useState<Participant[]>([])
  const [isCameraOn, setIsCameraOn] = useState(false)
  const [isMicOn, setIsMicOn] = useState(false)
  const localStreamRef = useRef<MediaStream | null>(null)
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const videoPublisherRef = useRef<{ stop: () => Promise<void> } | null>(null)
  const audioPublisherRef = useRef<{ stop: () => Promise<void> } | null>(null)
  const videoTrackNameRef = useRef<string | null>(null)
  const audioTrackNameRef = useRef<string | null>(null)

  // Track which remote participants are muted locally
  const [mutedParticipants, setMutedParticipants] = useState<Set<string>>(new Set())

  // Track which remote participants have their video unsubscribed locally
  const [videoUnsubscribedParticipants, setVideoUnsubscribedParticipants] = useState<Set<string>>(new Set())

  // Track expanded/maximized participant video
  const [expandedParticipantId, setExpandedParticipantId] = useState<string | null>(null)

  // Toggle local mute for a remote participant (actually unsubscribes/subscribes to audio)
  const toggleMuteParticipant = useCallback(async (participantId: string) => {
    const isMuted = mutedParticipants.has(participantId)

    if (isMuted) {
      // Currently muted, need to unmute (resubscribe to audio)
      console.debug(`[App] Unmuting participant ${participantId} - resubscribing to audio`)

      // Find participant to get audio track name
      const participant = participants.find(p => p.id === participantId)
      const audioTrackName = participant?.audioTrackName || `watchparty/${currentRoomId}/${participantId}/audio`

      if (audioTrackName) {
        try {
          const cleanup = await subscribeToAudioDatagrams(audioTrackName)
          audioSubscriptionCleanupsRef.current[participantId] = cleanup
          console.debug(`[App] Audio resubscription established for ${participantId}`)
        } catch (error) {
          console.error(`[App] Failed to resubscribe to audio for ${participantId}:`, error)
        }
      }

      setMutedParticipants(prev => {
        const newSet = new Set(prev)
        newSet.delete(participantId)
        return newSet
      })
    } else {
      // Currently unmuted, need to mute (unsubscribe from audio)
      console.debug(`[App] Muting participant ${participantId} - unsubscribing from audio`)

      const audioCleanup = audioSubscriptionCleanupsRef.current[participantId]
      if (audioCleanup) {
        audioCleanup()
        delete audioSubscriptionCleanupsRef.current[participantId]
        console.debug(`[App] Audio unsubscribed for ${participantId}`)
      }

      setMutedParticipants(prev => {
        const newSet = new Set(prev)
        newSet.add(participantId)
        return newSet
      })
    }
  }, [mutedParticipants, participants, currentRoomId])

  // Toggle local video subscription for a remote participant (unsubscribes/subscribes to video)
  const toggleVideoSubscription = useCallback(async (participantId: string) => {
    await toggleQueue.current.add(participantId, async () => {

      const isUnsubscribed = videoUnsubscribedParticipants.has(participantId)

      if (isUnsubscribed) {
        // Currently unsubscribed, need to resubscribe to video
        console.debug(`[App] Resubscribing to video for participant ${participantId}`)

        // Find participant to get video track name
        const participant = participants.find(p => p.id === participantId)
        const videoTrackName = participant?.videoTrackName || `watchparty/${currentRoomId}/${participantId}/video`

        // First, update state to show canvas (so it gets rendered and ref becomes available)
        setVideoUnsubscribedParticipants(prev => {
          const newSet = new Set(prev)
          newSet.delete(participantId)
          return newSet
        })

        const canvas = remoteCanvasRefs.current[participantId]
        console.debug(`[App] Track name: ${videoTrackName}, Canvas exists: ${!!canvas}`)

        if (videoTrackName && canvas) {
          try {
            if (subscriptionCleanupsRef.current[participantId]) {
              console.warn("Already subscribed, skipping")
              return
            }

            console.debug(`[App] Calling subscribeToPeer for ${videoTrackName}`)
            const cleanup = await subscribeToPeer(videoTrackName, canvas)


            subscriptionCleanupsRef.current[participantId] = cleanup

            console.debug(`[App] Video resubscription established for ${participantId}`)
          } catch (error) {
            console.error(`[App] Failed to resubscribe to video for ${participantId}:`, error)
            // Revert state on failure
            setVideoUnsubscribedParticipants(prev => {
              const newSet = new Set(prev)
              newSet.add(participantId)
              return newSet
            })
          }
        } else {
          console.error(`[App] Missing trackName (${videoTrackName}) or canvas (${!!canvas}) for resubscription to ${participantId}`)
          // Revert state if canvas not found
          setVideoUnsubscribedParticipants(prev => {
            const newSet = new Set(prev)
            newSet.add(participantId)
            return newSet
          })
        }
      } else {
        // Currently subscribed, need to unsubscribe from video
        console.debug(`[App] Unsubscribing from video for participant ${participantId}`)

        const videoCleanup = subscriptionCleanupsRef.current[participantId]
        if (videoCleanup) {
          console.debug(`[App] Calling cleanup function for ${participantId}`)
          videoCleanup()
          delete subscriptionCleanupsRef.current[participantId]
          console.debug(`[App] Video unsubscribed for ${participantId}`)
        } else {
          console.debug(`[App] No cleanup function found for ${participantId}`)
        }

        // Clear the canvas with gray background
        const canvas = remoteCanvasRefs.current[participantId]
        if (canvas) {
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.fillStyle = '#1f2937' // Gray background like video off
            ctx.fillRect(0, 0, canvas.width, canvas.height)
          }
        }

        // Update UI state after cleanup
        setVideoUnsubscribedParticipants(prev => {
          const newSet = new Set(prev)
          newSet.add(participantId)
          return newSet
        })
      }
    })
  }, [videoUnsubscribedParticipants, participants, currentRoomId])

  const waitForCanvas = async (userId: string, timeoutMs = 5000): Promise<HTMLCanvasElement> => {
    const startTime = Date.now();
    return new Promise((resolve, reject) => {
      const checkElement = () => {
        const canvas = remoteCanvasRefs.current[userId];
        if (canvas) {
          resolve(canvas);
        } else if (Date.now() - startTime > timeoutMs) {
          reject(new Error(`[App] Timeout waiting for canvas for user ${userId}`));
        } else {
          // Syncs perfectly with React's render cycle
          requestAnimationFrame(checkElement);
        }
      };
      checkElement();
    });
  };

  // 2. Helper to block until the User is populated in room state (fixes the chat UUID issue)
  const waitForParticipant = async (userId: string, timeoutMs = 5000): Promise<any> => {
    const startTime = Date.now();
    return new Promise((resolve) => {
      const checkUser = () => {
        const user = roomStateRef.current?.users.find(u => u.id === userId);
        if (user) {
          resolve(user);
        } else if (Date.now() - startTime > timeoutMs) {
          resolve({ id: userId, name: userId }); // Fallback to UUID if it truly times out
        } else {
          requestAnimationFrame(checkUser);
        }
      };
      checkUser();
    });
  };

  // Namespace subscription and participant publish handler
  useEffect(() => {
    console.log(`[App] MOQT Watcher Hook triggered. RoomID: ${roomState?.roomId}, UserID: ${roomState?.userId}`);
    if (!roomState?.roomId) return;

    let cleanupNamespaceWatcher: (() => void) | undefined;

    const initNamespaceWatcher = async () => {
      try {
        cleanupNamespaceWatcher = await watchRoomNamespace(
          roomState.roomId,
          (userId, trackType, trackNameStr, stream) => {
            if (userId === roomState?.userId) return false; // Ignore our own tracks

            if (trackType === 'video' ) {

              setParticipants(prev =>
                prev.map(p =>
                  p.id === userId
                    ? {
                      ...p,
                      isCameraOn: true,
                      isMicOn: p.isMicOn,
                      videoTrackName: trackNameStr,
                      audioTrackName: p.audioTrackName,
                    }
                    : p
                )
              );

              setRoomState(prev => {
                if (!prev) return prev;
                return {
                  ...prev,
                  users: prev.users.map(u =>
                    u.id === userId
                      ? { ...u, isCameraOn: true, isMicOn: u.isMicOn }
                      : u
                  ),
                };
              });
              if (subscriptionCleanupsRef.current[userId]) {
                console.log(`Already subscribed. Refusing redundant Push.`);
                return false;
              }
              const canvas = remoteCanvasRefs.current[userId];

              if (stream) {
                // 2. Cleanly "block" until React renders the canvas!
                waitForCanvas(userId)
                  .then((canvas) => {
                    console.log(`[App] Canvas mounted for ${userId}! Wiring up video.`);
                    const cleanup = decodeVideoStream(stream, canvas, trackNameStr);
                    subscriptionCleanupsRef.current[userId] = cleanup;
                  })
                  .catch((err) => console.error(err));
              }
            }

            else if (trackType === 'text' && !chatSubscriptionsRef.current.has(userId)) {
              if (stream) {
                // Mark this user as subscribed to chat so we don't open multiple readers
                chatSubscriptionsRef.current.add(userId);

                // Get the user's name for the chat UI
                const user = roomState?.users.find(u => u.id === userId) || { name: userId };

                const reader = stream.getReader();
                let stop = false;

                // Start the background reading loop (just like the video decoder does)
                (async () => {
                  try {
                    while (!stop) {
                      const { done, value: moqtObject } = await reader.read();
                      if (done) break;

                      // If we got a valid object with a payload, decode it and fire your callback
                      if (moqtObject && moqtObject.payload) {
                        const text = new TextDecoder().decode(moqtObject.payload);

                        const senderUser = await waitForParticipant(userId);
                        setChatHistory(prev => [...prev, {
                          sender: senderUser.name,
                          text: text,
                          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        }]);
                      }
                    }
                  } catch (err) {
                    console.error(`[App] Error reading chat stream for ${userId}:`, err);
                  } finally {
                    reader.releaseLock();
                    chatSubscriptionsRef.current.delete(userId);
                  }
                })();
              }
            }

            if (trackType === 'audio') {
              if (audioSubscriptionCleanupsRef.current[userId]) {
                audioSubscriptionCleanupsRef.current[userId]();
                delete audioSubscriptionCleanupsRef.current[userId];
              }

              console.log(`[App] Triggering local MOQT Audio setup for ${userId}`);

              acceptAudioPublishDatagrams(trackNameStr)
                .then(cleanup => {
                  audioSubscriptionCleanupsRef.current[userId] = cleanup;
                  console.debug(`[App] Local Audio datagrams hooked up for ${userId}`);
                })
                .catch(err => {
                  console.error(`[App] Failed to hook up audio for ${userId}:`, err);
                });
            }
            return true;
          },

          (userId, trackType) => {
            if (trackType === 'video') {
              // 1. Run the cleanup function to destroy the VideoDecoder
              if (subscriptionCleanupsRef.current[userId]) {
                subscriptionCleanupsRef.current[userId]();
                delete subscriptionCleanupsRef.current[userId];
              }

              // 2. Clear the frozen frame on the canvas (paint it gray/black)
              const canvas = remoteCanvasRefs.current[userId];
              if (canvas) {
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.fillStyle = '#1f2937'; // Tailwind gray-800
                  ctx.fillRect(0, 0, canvas.width, canvas.height);
                }
              }

              // 3. Update React state to hide the camera icon
              setParticipants(prev =>
                prev.map(p => p.id === userId ? { ...p, isCameraOn: false } : p)
              );
              setRoomState(prev => {
                if (!prev) return prev;
                return {
                  ...prev,
                  users: prev.users.map(u => u.id === userId ? { ...u, isCameraOn: false } : u),
                };
              });
            } else if (trackType === 'audio') {
              if (audioSubscriptionCleanupsRef.current[userId]) {
                audioSubscriptionCleanupsRef.current[userId]();
                delete audioSubscriptionCleanupsRef.current[userId];
              }
            }
          }

        );
      } catch (error) {
        console.error("[App] Failed to initialize namespace watcher:", error);
      }
    };

    initNamespaceWatcher();

    return () => {
      if (cleanupNamespaceWatcher) cleanupNamespaceWatcher();
    };
  }, [roomState?.roomId, roomState?.userId]);

  useEffect(() => {
    // Only run if we are in a room, have a user ID, and haven't initialized yet
    if (roomState?.roomId && roomState?.userId && !publisherSessionInitialized.current) {
      const init = async () => {
        try {
          console.debug('[App] Initializing Publisher Session...');
          // 1. Get the client (Singleton)
          const client = await connectToRelayForPublishing(window.appSettings.relayUrl);

          // 2. Create the persistent tracks (Video & Audio & Text)
          await initializePublisherSession(client, roomState.roomId, roomState.userId);

          publisherSessionInitialized.current = true;
        } catch (e) {
          console.error('[App] Failed to init publisher session:', e);
        }
      };
      init();
    }
  }, [roomState?.roomId, roomState?.userId]);

  // Sync URL with state
  useEffect(() => {
    const path = window.location.pathname
    if (path === '/' || path === '') {
      setCurrentPage('lobby')
      setCurrentRoomId(null)
    } else {
      const roomId = path.substring(1) // Remove leading /
      if (roomId) {
        setCurrentPage('room')
        setCurrentRoomId(roomId)
      }
    }
  }, [])

  // Check WebTransport support on mount
  useEffect(() => {
    setIsWebTransportSupported(typeof WebTransport !== 'undefined')
  }, [])

  // Auto-subscribe to relay once when app loads
  useEffect(() => {
    const autoSubscribe = async () => {
      if (!hasAutoSubscribedRef.current && isWebTransportSupported) {
        try {
          const namespaceStr = "moqtail-watch-party-on-demand";
          const trackNameStr = "bbb";
          console.debug('[moq-api] Subscribing to demo track. Namespace:', namespaceStr, 'Track:', trackNameStr);
          const namespace = Tuple.fromUtf8Path(namespaceStr);
          const fullTrackName = FullTrackName.tryNew(namespace, trackNameStr);
          await subscribeToTrack(fullTrackName)
          setRelaySubscribed(true)
          hasAutoSubscribedRef.current = true
        } catch (err) {
          console.error('[App] Auto-subscribe failed:', err)
        }
      }
    }
    autoSubscribe()
  }, [isWebTransportSupported])

  // Update URL when page changes
  useEffect(() => {
    if (currentPage === 'lobby') {
      window.history.pushState({}, '', '/')
    } else if (currentPage === 'room' && currentRoomId) {
      window.history.pushState({}, '', `/${currentRoomId}`)
    }
  }, [currentPage, currentRoomId])

  // Handle browser back/forward
  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname
      if (path === '/' || path === '') {
        setCurrentPage('lobby')
        setCurrentRoomId(null)
      } else {
        const roomId = path.substring(1)
        if (roomId) {
          setCurrentPage('room')
          setCurrentRoomId(roomId)
        }
      }
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  const timeToGroup = useCallback((timeSeconds: number): number => {
    return Math.floor(timeSeconds * settings.groupsPerSecond)
  }, [settings.groupsPerSecond])

  const timeToObject = useCallback((timeSeconds: number): number => {
    const fractionalSecond = timeSeconds % 1
    return Math.floor(fractionalSecond * settings.objectsPerGroup)
  }, [settings.objectsPerGroup])

  const isRangeBuffered = useCallback((startGroup: number, endGroup: number): boolean => {
    for (let g = startGroup; g <= endGroup; g++) {
      if (!bufferedRangesRef.current.has(g)) {
        return false
      }
    }
    return true
  }, [])

  const markGroupsBuffered = useCallback((startGroup: number, endGroup: number) => {
    for (let g = startGroup; g <= endGroup; g++) {
      bufferedRangesRef.current.add(g)
    }
  }, [])

  const enqueueAppend = useCallback((data: Uint8Array) => {
    const sb = sourceBufferRef.current
    if (!sb) {
      console.warn('[App] SourceBuffer not ready yet, dropping data')
      return
    }

    appendQueueRef.current.push(data)
    // avoid circular dependency
    const maybeAppend = () => {
      if (!sb || appendingRef.current || sb.updating) return
      const next = appendQueueRef.current.shift()
      if (!next) return

      appendingRef.current = true
      try {
        const copy = new Uint8Array(next)
        sb.appendBuffer(copy)
      } catch (e) {
        console.error('[App] appendBuffer error', e)
        appendingRef.current = false
      }
    }
    maybeAppend()
  }, [])

  const maybeAppendNext = useCallback(() => {
    const sb = sourceBufferRef.current
    if (!sb) return
    if (appendingRef.current) return
    if (sb.updating) return

    const next = appendQueueRef.current.shift()
    if (!next) return

    appendingRef.current = true
    try {
      // Create a copy to ensure it's an ArrayBuffer
      const copy = new Uint8Array(next)
      sb.appendBuffer(copy)
    } catch (e) {
      console.error('[App] appendBuffer error', e)
      appendingRef.current = false
    }
  }, [])

  const cleanupBuffer = useCallback((currentTimeSeconds: number) => {
    const sb = sourceBufferRef.current
    if (!sb || sb.updating) return

    try {
      const buffered = sb.buffered
      if (buffered.length === 0) return

      const t = currentTimeSeconds
      const back = settings.backBufferSeconds
      const ahead = settings.fetchAheadSeconds
      const totalBudget = settings.maxBufferSeconds

      const mainStart = Math.max(0, t - back)
      const mainEnd = t + ahead

      const ranges: { start: number; end: number }[] = []
      let totalDuration = 0
      for (let i = 0; i < buffered.length; i++) {
        const start = buffered.start(i)
        const end = buffered.end(i)
        if (end <= start) continue
        ranges.push({ start, end })
        totalDuration += (end - start)
      }

      if (ranges.length === 0) return

      if (totalDuration <= totalBudget) return

      let removeStart: number | null = null
      let removeEnd: number | null = null

      const first = ranges[0]
      const last = ranges[ranges.length - 1]

      if (first.end <= mainStart) {
        removeStart = first.start
        removeEnd = first.end
      }

      else if (last.start >= mainEnd) {
        removeStart = last.start
        removeEnd = last.end
      }
      else {
        if (first.start < mainStart && first.end > mainStart) {
          removeStart = first.start
          removeEnd = mainStart
        } else if (last.start < mainEnd && last.end > mainEnd) {
          removeStart = mainEnd
          removeEnd = last.end
        } else {
          const cutoff = Math.max(0, t - back)
          removeStart = first.start
          removeEnd = Math.min(first.end, cutoff)
          if (removeEnd > removeStart) {
            console.warn(
              `[App] cleanupBuffer: fallback trimming [${removeStart.toFixed(2)}, ${removeEnd.toFixed(2)}] due to tight budget`
            )
          } else {
            removeStart = null
            removeEnd = null
          }
        }
      }

      if (removeStart != null && removeEnd != null && removeEnd > removeStart) {
        try {
          sb.remove(removeStart, removeEnd)
          const startGroup = timeToGroup(removeStart)
          const endGroup = timeToGroup(removeEnd)
          for (let g = startGroup; g <= endGroup; g++) {
            bufferedRangesRef.current.delete(g)
          }
        } catch (e) {
          console.error('[App] cleanupBuffer: sb.remove failed', e)
        }
      }
    } catch (e) {
      console.error('[App] Error in cleanupBuffer:', e)
    }
  }, [
    settings.backBufferSeconds,
    settings.fetchAheadSeconds,
    settings.maxBufferSeconds,
    timeToGroup,
  ])

  // ============ SYNC PLAYBACK INTEGRATION ============

  const handleSyncRequired = useCallback((targetTime: number, targetGroup: number) => {
    if (userRole !== 'follower') {
      return
    }

    const prevLeader = leaderPositionRef.current
    const prevGroup = prevLeader?.group ?? null

    leaderPositionRef.current = { time: targetTime, group: targetGroup }

    if (prevGroup === null) {
      const desiredStart = Math.max(1, targetGroup)
      if (nextGroupRef.current < desiredStart) {
        console.debug(
          `[App] [Sync] Initial steering nextGroup from ${nextGroupRef.current} -> ${desiredStart} (targetGroup=${targetGroup})`
        )
        nextGroupRef.current = desiredStart
      }
      return
    }

    const deltaGroups = targetGroup - prevGroup
    const GROUPS_PER_SECOND = settings.groupsPerSecond
    const SEEK_THRESHOLD_GROUPS = settings.syncMaxAllowedDriftMs / 1000 * GROUPS_PER_SECOND

    if (deltaGroups < -SEEK_THRESHOLD_GROUPS) {
      console.debug(
        `[App] [Sync] Detected backward seek: leader group ${prevGroup} -> ${targetGroup} (Δ=${deltaGroups} groups)`
      )

      const sb = sourceBufferRef.current
      if (sb) {
        try {
          if (!sb.updating) {
            const buffered = sb.buffered
            if (buffered.length > 0) {
              const start = buffered.start(0)
              const end = buffered.end(buffered.length - 1)
              console.debug(`[App] [Sync] Clearing MSE buffer [${start.toFixed(2)}, ${end.toFixed(2)}]`)
              sb.remove(start, end)
            }
          } else {
            console.warn('[App] [Sync] SourceBuffer is updating, cannot clear immediately on seek')
          }
        } catch (e) {
          console.error('[App] [Sync] Failed to clear SourceBuffer on backward seek:', e)
        }
      }

      bufferedRangesRef.current.clear()
      appendQueueRef.current = []
      appendingRef.current = false

      const BACK_BUFFER_GROUPS = GROUPS_PER_SECOND // ~1 second of backbuffer
      const startGroup = Math.max(1, targetGroup - BACK_BUFFER_GROUPS)
      nextGroupRef.current = startGroup

      console.debug(
        `[App] [Sync] Reset bufferedRanges and nextGroup to ${startGroup} for backward seek to ${targetGroup}`
      )

      // Streaming loop will handle fetching now
      return
    }

    // ----- SMALL DRIFT / FORWARD MOVEMENT -----
    const fetchAheadGroups = settings.fetchAheadSeconds * GROUPS_PER_SECOND
    const desiredStart = Math.max(1, targetGroup)
    const desiredEnd = targetGroup + fetchAheadGroups

    // If we are behind the sync window, pull nextGroup forward
    if (nextGroupRef.current < desiredStart) {
      console.debug(
        `[App] [Sync] Steering nextGroup from ${nextGroupRef.current} -> ${desiredStart} (targetGroup=${targetGroup})`
      )
      nextGroupRef.current = desiredStart
    }

    // If we are oddly far ahead of the sync window (e.g. after forward over-fetch),
    // optionally clamp back inside the window as well:
    if (nextGroupRef.current > desiredEnd) {
      console.debug(
        `[App] [Sync] Clamping nextGroup from ${nextGroupRef.current} -> ${desiredEnd} (targetGroup=${targetGroup})`
      )
      nextGroupRef.current = desiredEnd
    }
  }, [settings.syncMaxAllowedDriftMs, userRole, settings.fetchAheadSeconds, settings.groupsPerSecond])


  const { syncDelta } = useSyncPlayback({
    syncService,
    role: userRole,
    videoRef,
    syncConfig,
    timeToGroup,
    timeToObject,
    onSyncRequired: handleSyncRequired,
    isIndependentMode,
    isLive,
  })

  // ============ SYNC & ROOM MANAGEMENT ============

  // Initialize sync service (only once, not dependent on syncConfig changes)
  useEffect(() => {
    const service = new SyncPlayService(DEFAULT_SYNC_CONFIG)
    setSyncService(service)

    service.connect().then(() => {
      setIsWsConnected(true)
      service.requestConfig()
      service.requestRoomsList()
    }).catch((error) => {
      console.error('[App] Failed to connect to sync server:', error)
      setIsWsConnected(false)
    })

    service.onRoomState((state) => {
      setRoomState(state)
      setUserRole(state.role)
      setIsConnected(true)

      if (state.role === 'follower' && state.currentPlaybackState) {
        initialPlaybackStateRef.current = {
          timestamp: state.currentPlaybackState.timestamp,
          isPlaying: state.currentPlaybackState.isPlaying,
        }
      }
    })


    service.onError((error) => {
      console.error('[App] Sync error:', error)
      alert(`Sync Error: ${error.message}`)
      setRequestState({ isLoading: false, error: error.message })
    })

    service.onRoomsList((response) => {
      setRooms(response.rooms)
    })

    service.onConfig((response) => {
      setServerConfig(response.config)
    })

    service.onUserJoined((message) => {

      // 1. Update Total Count
      setRoomState((currentState) => {
        if (!currentState) return currentState;
        if (currentState.users.some(u => u.id === message.userId)) {
          return currentState;
        }
        const newUser = {
          id: message.userId,
          name: message.userName,
          isCameraOn: false,
          isMicOn: false,
          videoTrackName: null,
          audioTrackName: null,
          role: 'follower' as const // Default role
        };


        return { ...currentState, totalUsers: message.totalUsers, users: [...currentState.users, newUser] };
      });

      // 2. Add New Participant to Grid
      setParticipants((prev) => {
        if (prev.some(p => p.id === message.userId)) return prev;

        return [...prev, {
          id: message.userId,
          name: message.userName,
          isLocal: false,
          isCameraOn: false, // Wait for media-update
          isMicOn: false,
          videoTrackName: null,
          audioTrackName: null,
        }];
      });
    });

    service.onUserLeft((message) => {
      console.debug('[App] ✌️ User Left:', message.userId);

      // 1. Clean up Video Subscription
      const cleanup = subscriptionCleanupsRef.current[message.userId];
      if (cleanup) {
        console.debug(`[App] Cleaning up video subscription for ${message.userId}`);
        cleanup();
        delete subscriptionCleanupsRef.current[message.userId];
      }
      subscriptionsRef.current.delete(message.userId);

      // 1b. Clean up Audio Subscription
      const audioCleanup = audioSubscriptionCleanupsRef.current[message.userId];
      if (audioCleanup) {
        console.debug(`[App] Cleaning up audio subscription for ${message.userId}`);
        audioCleanup();
        delete audioSubscriptionCleanupsRef.current[message.userId];
      }

      // 2. Clean up Chat Subscription
      // (Since we didn't store chat cleanup fns, just remove the lock so we could re-sub if they come back)
      chatSubscriptionsRef.current.delete(message.userId);

      // 3. Remove Canvas Ref
      if (remoteCanvasRefs.current[message.userId]) {
        delete remoteCanvasRefs.current[message.userId];
      }

      // 4. Update Room State (This triggers the UI update)
      setRoomState((currentState) => {
        if (!currentState) return currentState;

        const updatedUsers = currentState.users.filter(u => u.id !== message.userId);

        const updatedState = {
          ...currentState,
          users: updatedUsers, // <--- IMPORTANT: Remove them from the list!
          totalUsers: message.totalUsers,
        };

        // Handle Leader Promotion
        if (message.newLeaderId) {
          updatedState.leaderId = message.newLeaderId;
          if (message.newLeaderId === currentState.userId) {
            console.debug('[App] You have been promoted to Leader!');
            setUserRole('leader');
            updatedState.role = 'leader';
          }
        }

        return updatedState;
      });
    });

    return () => {
      service.disconnect()
    }
  }, []) // Empty dependency array - only create service once


  const handleRequestRooms = useCallback(() => {
    if (syncService && syncService.isConnected()) {
      syncService.requestRoomsList()
    }
  }, [syncService])

  const handleRequestConfig = useCallback(() => {
    if (syncService && syncService.isConnected()) {
      syncService.requestConfig()
    }
  }, [syncService])

  const handleJoinRoom = useCallback(async (roomId: string, role: UserRole, userName: string, videoId: string) => {
    if (!syncService || !serverConfig) {
      alert('Sync service not ready, please wait...')
      return
    }

    // Check if WebSocket is connected, if not wait for reconnection
    if (!syncService.isConnected()) {
      console.debug('[App] Sync service not connected, waiting for reconnection...')
      try {
        await syncService.connect()
        // Wait a bit for connection to stabilize
        await new Promise(resolve => setTimeout(resolve, 100))
      } catch (err) {
        console.error('[App] Failed to reconnect:', err)
        alert('Connection lost. Please refresh the page.')
        return
      }
    }

    try {
      setRequestState({ isLoading: true, error: null })

      const video = serverConfig.videoCatalog.find(v => v.id === videoId)
      const fullTrackNameStr = video?.trackName || 'moqtail/demo'

      const parts = fullTrackNameStr.split('/');
      const trackName = parts.pop() || '';
      const namespaceStr = parts.join('/');

      const namespace = Tuple.fromUtf8Path(namespaceStr);
      const fullTrackName = FullTrackName.tryNew(namespace, trackName);

      console.debug(`[App] Joining room ${roomId} as ${role} (${userName}) with track ${namespaceStr}/${trackName}`)

      setMainTrackName(fullTrackName)

      let joinSuccessful = false
      let joinError: string | null = null

      const handleRoomStateOnce = (state: RoomStateMessage) => {
        if (state.roomId === roomId) {
          joinSuccessful = true
          setUserRole(state.role)
        }
      }

      const handleErrorOnce = (error: ErrorMessage) => {
        joinError = error.message
      }

      const unsubRoomState = syncService.onRoomState(handleRoomStateOnce)
      const unsubError = syncService.onError(handleErrorOnce)

      syncService.joinRoom(roomId, role, userName, fullTrackNameStr)

      await new Promise(resolve => setTimeout(resolve, 800))

      unsubRoomState()
      unsubError()

      if (joinError) {
        setRequestState({ isLoading: false, error: joinError })
        return
      }

      if (!joinSuccessful) {
        setRequestState({ isLoading: false, error: 'Failed to join room' })
        return
      }

      // Navigate to room page
      setCurrentRoomId(roomId)
      setCurrentPage('room')

      await handleJoinRoomClick(role, fullTrackName)

    } catch (err) {
      console.error('[App] Join room failed', err)
      setRequestState({
        isLoading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncService, relaySubscribed, serverConfig])

  const handleLeaveRoom = useCallback(async () => {
    // Stop streaming first
    streamingRef.current = false

    // Clean up webcam/mic publishers
    if (videoPublisherRef.current) {
      await videoPublisherRef.current.stop()
      videoPublisherRef.current = null
    }
    if (audioPublisherRef.current) {
      await audioPublisherRef.current.stop()
      audioPublisherRef.current = null
    }
    stopMediaStream(localStreamRef.current)
    localStreamRef.current = null
    videoTrackNameRef.current = null
    audioTrackNameRef.current = null
    setIsCameraOn(false)
    setIsMicOn(false)
    setParticipants([])

    // Disconnect publisher client
    await disconnectPublisher()

    publisherSessionInitialized.current = false;

    await unsubscribeAll();

    subscriptionsRef.current.clear();
    chatSubscriptionsRef.current.clear();
    subscriptionCleanupsRef.current = {};

    // Clean up video resources
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl)
      setVideoUrl(null)
    }
    if (mediaSourceRef.current && mediaSourceRef.current.readyState === 'open') {
      try {
        mediaSourceRef.current.endOfStream()
      } catch (e) {
        console.warn('[App] Failed to end MediaSource:', e)
      }
    }

    setChatHistory([]); // <--- Wipe the messages
    setIsChatOpen(false); // <--- Close the sidebar
    setChatMessage(''); // <--- Clear any draft text

    // Reset refs and state
    mediaSourceRef.current = null
    sourceBufferRef.current = null
    hasJumpedAheadRef.current = false
    nextGroupRef.current = 1
    bufferedRangesRef.current.clear()
    appendQueueRef.current = []
    appendingRef.current = false
    leaderPositionRef.current = null
    initialPlaybackStateRef.current = null

    // Clear muted/unsubscribed participant states
    setMutedParticipants(new Set())
    setVideoUnsubscribedParticipants(new Set())
    setExpandedParticipantId(null)

    setUserRole(null)
    setRoomState(null)
    setIsIndependentMode(false)
    setIsConnected(false) // <--- Reset room connection state
    setIsWsConnected(false) // <--- Reset WebSocket connection state
    setMainTrackName(null) // <--- Clear the main track name

    // Navigate back to lobby immediately (before reconnect)
    setCurrentPage('lobby')
    setCurrentRoomId(null)

    // Disconnect and reconnect to properly leave the room on the server
    // disconnect() will close the WebSocket, which triggers the server's disconnect handler
    // This removes the user from the room and broadcasts the update
    if (syncService) {
      syncService.disconnect()
      // Reconnect after a short delay
      setTimeout(async () => {
        try {
          await syncService.connect()
          console.debug('[App] Reconnected after leaving room')
          setIsWsConnected(true) // <--- Mark WebSocket as connected
          handleRequestConfig()
          handleRequestRooms()
        } catch (err) {
          console.error('[App] Failed to reconnect:', err)
          setIsWsConnected(false)
        }
      }, 200)
    }
  }, [videoUrl, syncService, handleRequestConfig, handleRequestRooms])

  const handleToggleIndependentMode = useCallback(() => {
    if (userRole !== 'follower') return

    setIsIndependentMode(prev => {
      const newMode = !prev

      if (!newMode) {
        // When re-syncing, immediately sync to leader's current position
        const video = videoRef.current
        if (video && leaderPositionRef.current) {
          console.debug(`[App] Re-syncing to leader position: ${leaderPositionRef.current.time.toFixed(2)}s`)
          video.currentTime = leaderPositionRef.current.time
        }
      }

      return newMode
    })
  }, [userRole])

  // ============ WEBCAM HANDLERS ============

  const sendMediaStateUpdate = useCallback((overrideCamera?: boolean, overrideMic?: boolean) => {
    if (!syncService || !roomState) return

    const targetCamera = overrideCamera ?? isCameraOn;
    const targetMic = overrideMic ?? isMicOn;

    const message: MediaStateUpdateMessage = {
      type: 'media-state-update',
      isCameraOn: targetCamera,
      isMicOn: targetMic,
      videoTrackName: videoTrackNameRef.current,
      audioTrackName: audioTrackNameRef.current,
    }

    syncService.sendMessage(message)
  }, [syncService, roomState, isCameraOn, isMicOn])

const handleToggleCamera = useCallback(async () => {
    if (!currentRoomId || !roomState?.userId) return

    await localActionQueue.current.add('local-camera', async () => {
      const publisherClient = getPublisherClient();

      const isPublishing = !!videoPublisherRef.current
      if (isPublishing) {
        // --- TURN OFF LOGIC ---
        
        // 1. Stop pushing frames
        if (videoPublisherRef.current) {
          await videoPublisherRef.current.stop()
          videoPublisherRef.current = null
        }

        // 2. Tear down the track via MOQ (Triggers the freeze-frame clear on other clients!)
        if (publisherClient) {
          await stopVideoPublishing(publisherClient);
        }

        // 3. Stop local media tracks
        if (localStreamRef.current) {
          localStreamRef.current.getVideoTracks().forEach(track => {
            track.stop();
            localStreamRef.current?.removeTrack(track)
          })
          
          // Only nullify the whole stream if the mic is also off
          if (localStreamRef.current.getAudioTracks().length === 0) {
            localStreamRef.current = null;
          }
        }

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = null
        }

        videoTrackNameRef.current = null
        setIsCameraOn(false)
        console.debug('[App] Camera stopped')

      } else {
        // --- TURN ON LOGIC ---
        try {
          const pClient = publisherClient || await connectToRelayForPublishing(window.appSettings.relayUrl)

          const stream = await getUserMediaStream(true, isMicOn);
          localStreamRef.current = stream;

          if (localVideoRef.current) {
            localVideoRef.current.srcObject = stream
          }

          const trackPath = generateTrackName(currentRoomId, roomState.userId, 'video')
          videoTrackNameRef.current = trackPath
          
          // 1. Explicitly Announce the track to the Relay
          await startVideoPublishing(pClient, trackPath);

          // 2. Start capturing and encoding frames
          videoPublisherRef.current = await startVideoPublisher(pClient, stream, trackPath)

          setIsCameraOn(true)
          console.debug('[App] Camera started, publishing to:', trackPath)
        }
        catch (error) {
          console.error('[App] Failed to start camera:', error)
          if (localStreamRef.current) {
            localStreamRef.current.getVideoTracks().forEach(t => t.stop())
          }
          setIsCameraOn(false)
        }
      }
    })
  }, [currentRoomId, roomState?.userId, isCameraOn, isMicOn])

  const handleToggleMic = useCallback(async () => {
    if (!currentRoomId || !roomState?.userId) return

    try {
      if (isMicOn) {
        // Stop mic
        if (audioPublisherRef.current) {
          await audioPublisherRef.current.stop()
          audioPublisherRef.current = null
        }

        // Stop audio track only
        if (localStreamRef.current) {
          localStreamRef.current.getAudioTracks().forEach(track => track.stop())
        }

        audioTrackNameRef.current = null
        setIsMicOn(false)
        console.debug('[App] Microphone stopped')
        // Send update with explicit states - pass current camera state to avoid stale closure
        const currentCameraState = isCameraOn;
        setTimeout(() => sendMediaStateUpdate(currentCameraState, false), 100)
      } else {
        // Start mic - connect to relay with dedicated publisher client
        const publisherClient = await connectToRelayForPublishing(window.appSettings.relayUrl)

        // Get audio stream (keep video if already active)
        // Check if we have live audio tracks (not just existing but stopped/ended ones)
        let stream = localStreamRef.current
        const hasLiveAudioTrack = stream?.getAudioTracks().some(t => t.readyState === 'live')

        if (!stream || !hasLiveAudioTrack) {
          console.debug('[App] Getting fresh audio stream (no live audio tracks)')
          stream = await getUserMediaStream(isCameraOn, true)
          localStreamRef.current = stream

          // Update video preview if camera was on
          if (localVideoRef.current && isCameraOn) {
            localVideoRef.current.srcObject = stream
          }
        }

        // Generate track name and start publishing
        const trackPath = generateTrackName(currentRoomId, roomState.userId, 'audio')
        audioTrackNameRef.current = trackPath
        audioPublisherRef.current = await startAudioPublisher(publisherClient, stream, trackPath)

        setIsMicOn(true)
        console.debug('[App] Microphone started, publishing to:', trackPath)
        // Send update with explicit states - pass current camera state to avoid stale closure
        const currentCameraState = isCameraOn;
        setTimeout(() => sendMediaStateUpdate(currentCameraState, true), 100)
      }
    } catch (error) {
      console.error('[App] Error toggling microphone:', error)
    }
  }, [currentRoomId, roomState?.userId, isMicOn, isCameraOn, sendMediaStateUpdate])

  // Update participants when room state changes
  useEffect(() => {
    if (!roomState) {
      setParticipants([])
      return
    }

    const newParticipants: Participant[] = roomState.users.map(user => ({
      id: user.id,
      name: user.name,
      isCameraOn: user.isCameraOn,
      isMicOn: user.isMicOn,
      isLocal: user.id === roomState.userId,
      videoTrackName: user.videoTrackName,
      audioTrackName: user.audioTrackName,
    }))

    setParticipants(newParticipants)
  }, [roomState])

  useEffect(() => {
    if (!syncService) return;

    // Use the service method instead of raw websockets
    const unsubscribe = syncService.onParticipantMediaUpdate((update) => {
      // 1. Update React State (UI) - KEEPS UI SNAPPY
      setParticipants(prev =>
        prev.map(p =>
          p.id === update.userId
            ? {
              ...p,
              isCameraOn: update.isCameraOn,
              isMicOn: update.isMicOn,
              videoTrackName: update.videoTrackName,
              audioTrackName: update.audioTrackName,
            }
            : p
        )
      );

      setRoomState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          users: prev.users.map(u =>
            u.id === update.userId
              ? { ...u, isCameraOn: update.isCameraOn, isMicOn: update.isMicOn }
              : u
          ),
        };
      });

      // const isRemoteUser = update.userId !== roomState?.userId;
      // // Handle Video Subscription Logic (only for remote users)
      // if (!isRemoteUser) return;

      // // Get the existing promise chain for this user (or start a new one)
      // const previousOperation = subscriberOperationQueues.current[update.userId] || Promise.resolve();

      // // Append this new update to the end of the line
      // const nextOperation = previousOperation.then(async () => {

      //   // --- VIDEO LOGIC (Serialized) ---
      //   const trackName = update.videoTrackName || `watchparty/${roomState?.roomId}/${update.userId}/video`;

      //   if (update.isCameraOn && trackName) {
      //     // CHECK: Only subscribe if we are NOT already subscribed
      //     if (!subscriptionCleanupsRef.current[update.userId]) {
      //       const canvas = remoteCanvasRefs.current[update.userId];
      //       if (canvas) {
      //         try {
      //           // We AWAIT here. The next update cannot run until this finishes.
      //           // This prevents the "Unsubscribe while Subscribing" crash.
      //           // handleRemoteSubscription stores the cleanup internally
      //           await handleRemoteSubscription(update.userId, trackName, canvas);
      //         } catch (e) {
      //           console.error(`[Queue] Video sub failed for ${update.userId}`, e);
      //         }
      //       }
      //     } else {
      //       console.debug(`[Queue] Already subscribed to video for ${update.userId}, skipping`);
      //     }
      //   }
      //   else if (!update.isCameraOn) {
      //     // Clean up VIDEO
      //     const cleanup = subscriptionCleanupsRef.current[update.userId];
      //     if (cleanup) {
      //       console.debug(`[Queue] Camera OFF for ${update.userId} - Unsubscribing...`);
      //       try {
      //         await cleanup(); // Wait for network to finish unsubscribing
      //       } catch (e) { console.warn(e); }

      //       delete subscriptionCleanupsRef.current[update.userId];
      //       subscriptionsRef.current.delete(update.userId);
      //     }
      //   }

      //   // --- AUDIO LOGIC (Serialized) ---
      //   const audioTrackName = update.audioTrackName || `watchparty/${roomState?.roomId}/${update.userId}/audio`;

      //   if (update.isMicOn && audioTrackName) {
      //     // CHECK: Only subscribe if not already subscribed
      //     if (!audioSubscriptionCleanupsRef.current[update.userId]) {
      //       console.debug(`[Queue] Mic ON for ${update.userId} - Subscribing audio`);
      //       try {
      //         const cleanup = await subscribeToAudioDatagrams(audioTrackName);
      //         audioSubscriptionCleanupsRef.current[update.userId] = cleanup;
      //       } catch (error) {
      //         console.error(`[Queue] Audio sub failed for ${update.userId}:`, error);
      //       }
      //     }
      //   }
      //   else if (!update.isMicOn) {
      //     // Clean up AUDIO
      //     const audioCleanup = audioSubscriptionCleanupsRef.current[update.userId];
      //     if (audioCleanup) {
      //       console.debug(`[Queue] Mic OFF for ${update.userId} - Unsubscribing audio...`);
      //       try {
      //         await audioCleanup();
      //       } catch (e) { console.warn(e); }

      //       delete audioSubscriptionCleanupsRef.current[update.userId];
      //     }
      //   }

      // }).catch((err) => {
      //   console.error(`[Queue] Critical error in media queue for ${update.userId}`, err);
      // });

      // // Update the Ref so the next event waits for this one
      // subscriberOperationQueues.current[update.userId] = nextOperation;
    });


    return () => {
      unsubscribe();
    };
  }, [syncService, roomState]);

  // Cleanup webcam on leave room
  useEffect(() => {
    return () => {
      // Cleanup on unmount
      if (videoPublisherRef.current) {
        videoPublisherRef.current.stop()
      }
      if (audioPublisherRef.current) {
        audioPublisherRef.current.stop()
      }
      stopMediaStream(localStreamRef.current)
    }
  }, [])

  // Set local video preview when camera is turned on (after element renders)
  useEffect(() => {
    if (isCameraOn && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current
      console.debug('[App] Local video preview attached')
    }
  }, [isCameraOn])

  const handleJoinRoomClick = async (role: UserRole, fullTrackName: FullTrackName) => {
    try {
      setRequestState({ isLoading: true, error: null });
      streamingRef.current = true;

      if (role === 'follower') {
        if (leaderPositionRef.current) {
          nextGroupRef.current = leaderPositionRef.current.group + 1;
        } else if (initialPlaybackStateRef.current) {
          nextGroupRef.current = timeToGroup(initialPlaybackStateRef.current.timestamp);
        } else {
          nextGroupRef.current = 1;
        }
      } else {
        nextGroupRef.current = 1;
      }

      const ms = new MediaSource();
      mediaSourceRef.current = ms;
      const url = URL.createObjectURL(ms);

      const isLive = fullTrackName.namespace.fields[0].toUtf8().includes('live');

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('MediaSource initialization timeout'));
        }, 10000);

        ms.addEventListener('sourceopen', async () => {
          try {
            console.debug('[App] isTypeSupported', MediaSource.isTypeSupported(isLive ? MSE_MIME_LIVE : MSE_MIME));
            clearTimeout(timeout);
            const sb = ms.addSourceBuffer(isLive ? MSE_MIME_LIVE : MSE_MIME);
            sourceBufferRef.current = sb;

            sb.addEventListener('updateend', () => {
              appendingRef.current = false;
              maybeAppendNext();
            });

            setRequestState((prev) => ({ ...prev, isLoading: false }));

            resolve();

            if (isLive) {
              console.debug('[App] Live track detected');
              if (videoRef.current) {
                console.log('[App] Attaching MSEBuffer for live playback');
                MSEBuffer.attachSingleton(videoRef.current);
              }
              (async () => {
                const initData = getLiveTrackInitData();
                enqueueAppend(initData);

                await subscribeToTrack(fullTrackName, (payload) => {
                  enqueueAppend(payload);
                  if (sb.buffered.length > 0) {
                    const diff = sb.buffered.end(sb.buffered.length - 1) - sb.buffered.start(sb.buffered.length - 1);
                    if (videoRef.current!.currentTime === 0 && diff > 1) {
                      videoRef.current!.currentTime = sb.buffered.end(sb.buffered.length - 1); // Jump to near-live
                    }
                  }

                });
              })();


              (async () => {
                let audioTrackName = FullTrackName.tryNew(
                  fullTrackName.namespace,
                  'audio'
                );
                await subscribeToTrack(audioTrackName, (payload) => {
                  enqueueAppend(payload);
                });
              })();


              return;
            }

            const initData = await requestInitWithMOQ(fullTrackName!);
            enqueueAppend(initData);
            bufferedRangesRef.current.add(0);


            // Start the streaming loop in the background
            (async () => {
              try {
                while (streamingRef.current) {
                  const video = videoRef.current;

                  let currentTimeSeconds: number;
                  let currentGroup: number;

                  if (userRole === 'follower') {
                    if (leaderPositionRef.current) {
                      currentTimeSeconds = leaderPositionRef.current.time;
                      currentGroup = leaderPositionRef.current.group;
                    } else if (initialPlaybackStateRef.current) {
                      currentTimeSeconds = initialPlaybackStateRef.current.timestamp;
                      currentGroup = timeToGroup(currentTimeSeconds);
                    } else {
                      currentTimeSeconds = video?.currentTime || 0;
                      currentGroup = timeToGroup(currentTimeSeconds);
                    }
                  } else {
                    currentTimeSeconds = video?.currentTime || 0;
                    currentGroup = timeToGroup(currentTimeSeconds);
                  }

                  const fetchAheadGroups = settings.fetchAheadSeconds * settings.groupsPerSecond;
                  const maxGroupToFetch = currentGroup + fetchAheadGroups;

                  // For followers: on first join, jump to leader's position to fetch relevant data immediately
                  if (userRole === 'follower' && leaderPositionRef.current && !hasJumpedAheadRef.current && currentGroup > 1) {
                    const jumpToGroup = Math.max(1, currentGroup);
                    console.debug(`[App] [Follower] Initial jump to leader position: nextGroup ${nextGroupRef.current} → ${jumpToGroup} (leader at group ${currentGroup})`);
                    nextGroupRef.current = jumpToGroup;
                    hasJumpedAheadRef.current = true;
                  }

                  // If nextGroup is far behind (e.g. after a user seek), skip ahead
                  const desiredMin = Math.max(1, currentGroup - 1)
                  if (nextGroupRef.current < desiredMin) {
                    console.debug(`[App] Skipping ahead: nextGroup ${nextGroupRef.current} -> ${desiredMin}`)
                    nextGroupRef.current = desiredMin
                  }

                  // Fetch a small batch starting from nextGroup
                  const targetGroup = nextGroupRef.current;
                  const endGroup = Math.min(targetGroup + 5, maxGroupToFetch);

                  if (!isRangeBuffered(targetGroup, endGroup)) {
                    console.debug(`[App] Fetching groups ${targetGroup} to ${endGroup}`);

                    try {
                      await fetchRangeStreamingWithMOQ(
                        fullTrackName,
                        targetGroup,
                        0,
                        endGroup,
                        0,
                        (payload) => {
                          enqueueAppend(payload);
                        },
                      );

                      markGroupsBuffered(targetGroup, endGroup);
                      nextGroupRef.current = endGroup + 1;
                    } catch (err) {
                      console.error(`[App] Error fetching groups ${targetGroup} to ${endGroup}:`, err);
                    }
                  } else {
                    nextGroupRef.current = endGroup + 1;
                  }

                  cleanupBuffer(currentTimeSeconds);
                  await new Promise((r) => setTimeout(r, settings.fetchThrottleMs));
                }
              } catch (err) {
                console.error('[App] Streaming loop failed', err);
                setRequestState({
                  isLoading: false,
                  error: err instanceof Error ? err.message : String(err),
                });
                streamingRef.current = false;
                try {
                  ms.endOfStream('network');
                } catch (e) {
                  console.error('[App] Failed to end stream:', e);
                }
              }
            })();
          } catch (e) {
            reject(e);
            console.error('[App] Error in sourceopen handler', e);
            setRequestState({
              isLoading: false,
              error: e instanceof Error ? e.message : String(e),
            });
            streamingRef.current = false;
            try {
              ms.endOfStream('network');
            } catch (endErr) {
              console.error('[App] Failed to end stream:', endErr);
            }
          }
        });

        setVideoUrl(url);
      });
    } catch (err) {
      console.error('[App] Join room failed', err);
      setRequestState({
        isLoading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleSendMessage = useCallback((messageText: string) => {
    if (!messageText.trim() || !roomState) return;

    // 1. Send via MOQT
    sendChatMessage(roomState.roomId, roomState.userId, messageText);

    // 2. Add to local UI immediately
    setChatHistory(prev => [...prev, {
      sender: 'You',
      text: messageText,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }]);
  }, [roomState]);

  // ============ VIDEO EVENT HANDLERS ============

  const handleSeeking = useCallback(async () => {
    if (userRole === 'follower' && !isIndependentMode) {
      return
    }

    const isLive = mainTrackName!.namespace.fields[0].toUtf8().includes('live');

    if (isLive) {
      console.debug('[App] Seeking ignored for live track');
      return;
    }

    const video = videoRef.current
    if (!video || isSeeking.current) return

    const seekTime = video.currentTime
    const seekGroup = timeToGroup(seekTime)
    const fetchAheadGroups = settings.fetchAheadSeconds * settings.groupsPerSecond
    let endGroup = seekGroup + fetchAheadGroups - 1

    const startGroup = seekGroup
    endGroup = Math.min(seekGroup + 5, endGroup)

    if (!isRangeBuffered(startGroup, endGroup)) {
      isSeeking.current = true
      setRequestState({ isLoading: true, error: null })
      try {
        console.debug(`[App] Fetching groups ${startGroup} to ${endGroup} for seek`)
        nextGroupRef.current = startGroup
        // Advance nextGroup immediately to avoid the streaming loop fetching overlapping ranges
        nextGroupRef.current = Math.max(nextGroupRef.current, endGroup + 1)

        const fragmentData = await requestFragmentRangeBodyWithMOQ(mainTrackName!, {
          startGroupId: startGroup,
          startObjectId: 0,
          endGroupId: endGroup,
          endObjectId: 0,
        })
        enqueueAppend(fragmentData)
        markGroupsBuffered(startGroup, endGroup)

        setRequestState({ isLoading: false, error: null })
      } catch (err) {
        console.error(`[App] Seek fetch failed for groups ${startGroup} to ${endGroup}:`, err)
        setRequestState({
          isLoading: false,
          error: err instanceof Error ? err.message : String(err),
        })
      } finally {
        isSeeking.current = false
      }
    } else {
      console.debug(`[App] Seek target already buffered`)
      nextGroupRef.current = Math.max(nextGroupRef.current, seekGroup + fetchAheadGroups)
    }
  }, [userRole, isIndependentMode, settings, timeToGroup, isRangeBuffered, enqueueAppend, markGroupsBuffered])

  // Update playback info display
  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    const time = video.currentTime
    const group = timeToGroup(time)
    const object = timeToObject(time)

    setCurrentTime(time)
    setCurrentGroup(group)
    setCurrentObject(object)
  }, [timeToGroup, timeToObject])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    video.addEventListener('seeking', handleSeeking)
    video.addEventListener('timeupdate', handleTimeUpdate)

    return () => {
      video.removeEventListener('seeking', handleSeeking)
      video.removeEventListener('timeupdate', handleTimeUpdate)
    }
  }, [handleSeeking, handleTimeUpdate, videoUrl])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !videoUrl || userRole !== 'follower' || !initialPlaybackStateRef.current) return

    const applyInitialState = () => {
      const initialState = initialPlaybackStateRef.current
      if (!initialState) return

      video.currentTime = initialState.timestamp

      if (initialState.isPlaying) {
        // For playing video, wait for enough data to be buffered before playing
        const tryPlay = () => {
          if (video.readyState >= 3) { // HAVE_FUTURE_DATA or better
            video.play().catch((error) => {
              console.error('[App] Error starting playback:', error)
            })
          } else {
            video.addEventListener('canplay', () => {
              video.play().catch((error) => {
                console.error('[App] Error starting playback:', error)
              })
            }, { once: true })
          }
        }
        tryPlay()
      } else {
        // If the video should be paused, we still need to load the frame
        // The seek will happen automatically when currentTime is set
      }

      initialPlaybackStateRef.current = null
    }

    if (video.readyState >= 2) {
      applyInitialState()
    } else {
      video.addEventListener('loadeddata', applyInitialState, { once: true })
      return () => {
        video.removeEventListener('loadeddata', applyInitialState)
      }
    }
  }, [videoUrl, userRole])

  // Auto-play for leader after joining (and for all users in live mode)
  useEffect(() => {
    const video = videoRef.current
    if (!video || !videoUrl || (userRole !== 'leader' && !isLive)) return

    const autoPlay = () => {
      // Wait for enough data to be buffered
      const checkBufferAndPlay = () => {
        if (video.readyState >= 2) { // HAVE_FUTURE_DATA or better
          setTimeout(() => {
            video.play().catch((error) => {
              console.error('[App] Auto-play failed:', error)
            })
          }, settings.autoPlayDelayMs)
        } else {
          video.addEventListener('canplay', () => {
            setTimeout(() => {
              video.play().catch((error) => {
                console.error('[App] Auto-play failed:', error)
              })
            }, settings.autoPlayDelayMs)
          }, { once: true })
        }
      }

      if (video.readyState >= 2) {
        checkBufferAndPlay()
      } else {
        video.addEventListener('loadeddata', checkBufferAndPlay, { once: true })
      }
    }

    autoPlay()
  }, [videoUrl, userRole, isLive, settings.autoPlayDelayMs])

  useEffect(() => {
    return () => {
      streamingRef.current = false
      if (mediaSourceRef.current && mediaSourceRef.current.readyState === 'open') {
        try {
          mediaSourceRef.current.endOfStream()
        } catch (e) {
          console.error('[App] Failed to end stream on cleanup:', e)
        }
      }
      disconnectMOQ().catch((e) => console.error('[App] error in disconnectMOQ', e))
    }
  }, [])

  return (
    <div className="mp4-requester-container">

      {currentPage === 'lobby' ? (
        <div className="mp4-requester-lobby-wrapper">
          <div className="mp4-requester-lobby">
            <div className="mp4-requester-logo">
              <img src="/moqtail.svg" alt="MOQtail Logo" />
            </div>

            <div className="mp4-requester-content">
              <h1 className="mp4-requester-title">MOQ-n-Roll:<br />Live Sports Watch Parties</h1>

              {/* WebTransport Warning */}
              {!isWebTransportSupported && (
                <div className="compatibility-error" style={{ marginBottom: '20px' }}>
                  <strong>⚠️ WebTransport Not Supported</strong>
                  <p>
                    This application requires WebTransport support. Please enable it.
                  </p>
                </div>
              )}

              <RoomControls
                onJoinRoom={handleJoinRoom}
                onRequestRooms={handleRequestRooms}
                onRequestConfig={handleRequestConfig}
                rooms={rooms}
                config={serverConfig}
                disabled={requestState.isLoading || !syncService || !isWsConnected || !isWebTransportSupported}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="room-page-container">
          {/* Header Bar - Shows on hover */}
          <div
            className={`room-header-bar ${isHeaderHovered ? 'header-visible' : 'header-hidden'}`}
            onMouseEnter={() => setIsHeaderHovered(true)}
            onMouseLeave={() => setIsHeaderHovered(false)}
          >
            <div className="header-content">
              <div className="header-left">
                <SyncStatusIndicator
                  role={userRole!}
                  roomId={roomState?.roomId || ''}
                  leaderName={roomState?.leaderName || null}
                  totalUsers={roomState?.totalUsers || 0}
                  syncDelta={userRole === 'follower' ? syncDelta : undefined}
                  isConnected={isConnected}

                  // NEW: SKIP THRESHOLD (Zone 3)
                  skipThreshold={userRole === 'follower' ? syncConfig.skipThresholdSeconds : undefined}
                  onSkipThresholdChange={(newVal) => setSyncConfig(p => ({
                    ...p, skipThresholdSeconds: newVal
                  }))}

                  // NEW: DEADZONE (Zone 1)
                  deadzone={userRole === 'follower' ? syncConfig.deadzoneSeconds : undefined}
                  onDeadzoneChange={(newVal) => setSyncConfig(p => ({
                    ...p, deadzoneSeconds: newVal
                  }))}

                  // NEW: PACING (Zone 2)
                  pacingRate={userRole === 'follower' ? syncConfig.pacingRate : undefined}
                  onPacingRateChange={(newVal) => setSyncConfig(p => ({
                    ...p, pacingRate: newVal
                  }))}

                  minDriftMs={settings.syncMinAllowedDriftMs}
                  maxDriftMs={settings.syncMaxAllowedDriftMs}
                />
              </div>
              <div className="header-right">
                {userRole === 'follower' && !isIndependentMode && !isLive && (
                  <button
                    type="button"
                    onClick={handleToggleIndependentMode}
                    className="header-btn"
                  >
                    Standalone Playback
                  </button>
                )}
                {isIndependentMode && (
                  <button
                    type="button"
                    onClick={handleToggleIndependentMode}
                    className="header-btn"
                  >
                    Re-Sync with Leader
                  </button>
                )}
              </div>
            </div>
            {isIndependentMode && (
              <div className="independent-mode-banner">
                <strong>Standalone Playback Mode</strong> - You are playing independently from the leader
              </div>
            )}
          </div>

          {/* Header Indicator - only icon is hoverable */}
          {!isHeaderHovered && (
            <div
              className="header-indicator"
              onMouseEnter={() => setIsHeaderHovered(true)}
            >
              <span className="header-indicator-icon">▼</span>
              <span className="header-indicator-text">Room Info</span>
            </div>
          )}

          {/* Camera Boxes Row - Top */}
          {videoUrl && (
            <div className="camera-boxes-row">
              {/* Self (You) - First */}
              {participants.filter(p => p.isLocal).map((localUser, _index) => (
                <div
                  key={localUser.id}
                  className="camera-box camera-box-self"
                >
                  <div className={`camera-video-area ${isCameraOn ? '' : ''}`}>
                    {isCameraOn ? (
                      <video
                        ref={localVideoRef}
                        className="camera-feed"
                        autoPlay
                        muted
                        playsInline
                        poster=""
                      />
                    ) : (
                      <div className="camera-off-placeholder">
                        <div className="camera-initials">
                          {localUser.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase()}
                        </div>
                      </div>
                    )}
                    {/* Name overlay at bottom-left */}
                    <div className="camera-name-bottom">
                      <span className="camera-name">{localUser.name} (You)</span>
                    </div>
                  </div>
                </div>
              ))}

              {/* Overlay for expanded video */}
              {expandedParticipantId && (
                <div
                  className="expanded-overlay"
                  onClick={() => setExpandedParticipantId(null)}
                />
              )}

              {/* Remote Participants */}
              {participants.filter(p => !p.isLocal).map((participant, _index) => (
                <div key={participant.id} className={`camera-box ${expandedParticipantId === participant.id ? 'expanded' : ''}`}>
                  <div className={`camera-video-area`}>
                    {/* Always render the canvas so the ref persists */}
                    <canvas
                      ref={(el) => {
                        if (el) remoteCanvasRefs.current[participant.id] = el
                      }}
                      className="camera-feed"
                      style={{
                        display: participant.isCameraOn && !videoUnsubscribedParticipants.has(participant.id) ? 'block' : 'none'
                      }}
                    />
                    {/* Show placeholder when camera is off OR video is unsubscribed */}
                    {(!participant.isCameraOn || videoUnsubscribedParticipants.has(participant.id)) && (
                      <div className="camera-off-placeholder">
                        <div className="camera-initials">
                          {participant.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase()}
                        </div>
                      </div>
                    )}
                    {/* Name overlay at bottom-left */}
                    <div className="camera-name-bottom">
                      <span className="camera-name">{participant.name}</span>
                    </div>
                    {/* Maximize button - top right - demo-timetravel style */}
                    <div className="camera-controls-top">
                      <button
                        className="camera-control-btn info-btn"
                        title={`Info about ${participant.name}`}
                        onClick={() => {/* Info functionality to be added later */ }}
                      >
                        <Info size={14} />
                      </button>
                      <button
                        className="camera-control-btn maximize-btn"
                        title={expandedParticipantId === participant.id ? `Minimize ${participant.name}'s video` : `Maximize ${participant.name}'s video`}
                        onClick={() => setExpandedParticipantId(expandedParticipantId === participant.id ? null : participant.id)}
                      >
                        <Maximize2 size={14} />
                      </button>
                    </div>
                    {/* Control buttons - bottom right - demo-timetravel style */}
                    <div className="camera-controls-bottom">
                      {/* Audio toggle button - Mic/MicOff like bottom panel */}
                      <button
                        className={`camera-control-btn ${mutedParticipants.has(participant.id) ? 'off' : ''}`}
                        title={mutedParticipants.has(participant.id) ? `Unmute ${participant.name}` : `Mute ${participant.name}`}
                        onClick={() => toggleMuteParticipant(participant.id)}
                      >
                        {mutedParticipants.has(participant.id) ? (
                          <MicOff size={14} />
                        ) : (
                          <Mic size={14} />
                        )}
                      </button>
                      {/* Video subscription toggle button */}
                      <button
                        className={`camera-control-btn ${videoUnsubscribedParticipants.has(participant.id) ? 'off' : ''}`}
                        title={videoUnsubscribedParticipants.has(participant.id) ? `Open ${participant.name}'s video` : `Close ${participant.name}'s video`}
                        onClick={() => toggleVideoSubscription(participant.id)}
                      >
                        {videoUnsubscribedParticipants.has(participant.id) ? (
                          <VideoOff size={14} />
                        ) : (
                          <Video size={14} />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Main Content Area */}
          <div className="main-content-area">
            {/* Video Player Section */}
            <div className={`video-section ${isChatOpen ? 'with-chat' : ''}`}>
              {requestState.error && (
                <div className="mp4-requester-error">
                  Error: {requestState.error}
                </div>
              )}

              {requestState.isLoading && (
                <div className="loading-indicator">
                  Loading video...
                </div>
              )}

              {videoUrl && (
                <div className="video-player-container">
                  <video
                    ref={videoRef}
                    controls={
                      !mainTrackName?.namespace.fields[0].toUtf8().includes('live') &&
                      (userRole === 'leader' || (userRole === 'follower' && isIndependentMode))
                    }
                    className="video-player"
                    src={videoUrl}
                    onContextMenu={(e) => e.preventDefault()}
                  />

                  {/* Custom volume control for synced followers */}
                  {((userRole === 'follower' && !isIndependentMode) ||
                    mainTrackName?.namespace.fields[0].toUtf8().includes('live')
                  ) && (
                      <div
                        onMouseEnter={() => setShowVolumeControl(true)}
                        onMouseLeave={() => setShowVolumeControl(false)}
                        className="volume-control-wrapper"
                      >
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="white"
                          style={{ cursor: 'pointer', minWidth: '20px' }}
                        >
                          {volume === 0 ? (
                            <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                          ) : (
                            <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z" />
                          )}
                        </svg>
                        {showVolumeControl && (
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={volume}
                            onChange={(e) => {
                              const newVolume = parseInt(e.target.value)
                              setVolume(newVolume)
                              const video = videoRef.current
                              if (video) {
                                video.volume = newVolume / 100
                              }
                            }}
                            className="volume-slider"
                          />
                        )}
                      </div>
                    )}

                  {/* Playback Info Toggle Icon */}
                  <div
                    onClick={() => setShowPlaybackInfo(!showPlaybackInfo)}
                    title="Playback Details"
                    className={`playback-info-toggle ${showPlaybackInfo ? 'active' : ''}`}
                  >
                    i
                  </div>

                  {/* Playback Info Overlay */}
                  {showPlaybackInfo && (() => {
                    const minutes = Math.floor(currentTime / 60)
                    const seconds = Math.floor(currentTime % 60)
                    const formattedTime = `${minutes}:${seconds.toString().padStart(2, '0')}`

                    return (
                      <div className="playback-info-overlay">
                        <div className="playback-info-header">
                          Playback Statistics
                        </div>
                        <div className="playback-info-content">
                          <div>Time: {formattedTime} ({currentTime.toFixed(3)}s)</div>
                          <div>Current MOQT Group: {currentGroup}</div>
                          <div>Current MOQT Object: {currentObject}</div>
                          <div>Total Buffered Groups: {bufferedRangesRef.current.size} groups</div>
                        </div>
                      </div>
                    )
                  })()}
                </div>
              )}
            </div>

            {/* Chat Panel - Right Side */}
            {isChatOpen && (
              <div className="chat-panel">
                <button
                  className="chat-close-btn"
                  onClick={() => setIsChatOpen(false)}
                  title="Close chat"
                >
                  ✕
                </button>
                <Chat
                  messages={chatHistory}
                  onSendMessage={handleSendMessage}
                  currentUserName={roomState?.users.find(u => u.id === roomState.userId)?.name}
                />
              </div>
            )}
          </div>

          {/* Bottom Controls - Floating Circular Buttons */}
          <div className="bottom-controls">
            <button
              className={`control-btn ${isMicOn ? '' : 'off'}`}
              onClick={handleToggleMic}
              title={isMicOn ? "Mute" : "Unmute"}
            >
              {isMicOn ? (
                <Mic size={20} />
              ) : (
                <MicOff size={20} />
              )}
            </button>
            <button
              className={`control-btn ${isCameraOn ? '' : 'off'}`}
              onClick={handleToggleCamera}
              title={isCameraOn ? "Stop Video" : "Start Video"}
            >
              {isCameraOn ? (
                <Video size={20} />
              ) : (
                <VideoOff size={20} />
              )}
            </button>
            <button
              className="control-btn leave-btn"
              onClick={handleLeaveRoom}
              title="Leave"
            >
              <PhoneOff size={20} />
            </button>
            {/* Chat Toggle - on the right */}
            <button
              className={`control-btn chat-btn ${isChatOpen ? 'active' : ''}`}
              onClick={() => setIsChatOpen(!isChatOpen)}
              title={isChatOpen ? "Close chat" : "Open chat"}
            >
              <MessageSquare size={20} />
            </button>
          </div>
        </div>
      )}

    </div>
  )
}

export default App
