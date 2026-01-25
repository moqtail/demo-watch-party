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

import { useEffect, useState, useRef, useCallback } from 'react'
import type { RequestState, UserRole, SyncConfig, RoomStateMessage, RoomInfo, ServerConfig, ErrorMessage, AppSettings, Participant, MediaStateUpdateMessage } from '../types'
import {
  disconnectMOQ,
  subscribeToDemo,
  requestInitWithMOQ,
  requestFragmentRangeBodyWithMOQ,
  fetchRangeStreamingWithMOQ,
  subscribeToPeer,
  subscribeToChat,
  subscribeToAudioDatagrams,
  unsubscribeAll,
} from '../moq-api'
import { SyncPlayService } from '../services/SyncPlayService'
import { useSyncPlayback } from '../hooks/useSyncPlayback'
import { RoomControls } from '../components/RoomControls'
import { SyncStatusIndicator } from '../components/SyncStatusIndicator'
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
} from '../hooks/useWebcamPublisher'
import '../MP4Requester.css'
import './App.css'

const MSE_MIME = 'video/mp4; codecs="avc1.64001F, mp4a.40.2"'

const DEFAULT_SYNC_CONFIG: SyncConfig = {
  deltaThresholdSeconds: window.appSettings.deltaThresholdSeconds,
  leaderBroadcastIntervalMs: window.appSettings.leaderBroadcastIntervalMs,
  wsUrl: window.appSettings.wsUrl,
  wsReconnectDelayMs: window.appSettings.wsReconnectDelayMs,
};

function App() {
  const [settings] = useState<AppSettings>(window.appSettings)

  const [syncConfig, setSyncConfig] = useState<SyncConfig>({
    ...DEFAULT_SYNC_CONFIG,
    deltaThresholdSeconds: window.appSettings.defaultMaxAllowedDriftMs / 1000,
  })

  const [requestState, setRequestState] = useState<RequestState>({
    isLoading: false,
    error: null,
  })

  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const [relaySubscribed, setRelaySubscribed] = useState(false)
  const hasAutoSubscribedRef = useRef(false)

  // Track which peers we are currently subscribed to
  const subscriptionsRef = useRef<Set<string>>(new Set());

  // Track cleanup functions (to stop decoders when users leave/turn off cam)
  const subscriptionCleanupsRef = useRef<Record<string, () => void>>({});

  // Track audio subscription cleanup functions
  const audioSubscriptionCleanupsRef = useRef<Record<string, () => void>>({});

  // Initialize the canvas map (you were using this but didn't define it)
  const remoteCanvasRefs = useRef<Record<string, HTMLCanvasElement | null>>({});

  const publisherSessionInitialized = useRef(false);

  // State for chat
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatMessage, setChatMessage] = useState('');
  const [chatHistory, setChatHistory] = useState<{ sender: string, text: string, time: string }[]>([]);

  // Ref to track active chat subscriptions so we don't duplicate them
  const chatSubscriptionsRef = useRef<Set<string>>(new Set());

  // Routing state
  const [currentPage, setCurrentPage] = useState<'lobby' | 'room'>('lobby')
  const [currentRoomId, setCurrentRoomId] = useState<string | null>(null)

  const [rooms, setRooms] = useState<RoomInfo[]>([])
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null)

  const [syncService, setSyncService] = useState<SyncPlayService | null>(null)
  const [userRole, setUserRole] = useState<UserRole | null>(null)
  const [roomState, setRoomState] = useState<RoomStateMessage | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const initialPlaybackStateRef = useRef<{ timestamp: number; isPlaying: boolean } | null>(null)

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

  // ============ UTILITY FUNCTIONS ============

  const waitForCanvas = async (userId: string, timeoutMs = 3000): Promise<HTMLCanvasElement> => {
    const start = Date.now();

    return new Promise((resolve, reject) => {
      const check = () => {
        const canvas = remoteCanvasRefs.current[userId];
        if (canvas) {
          resolve(canvas);
          return;
        }

        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for canvas for user ${userId}`));
          return;
        }

        requestAnimationFrame(check); // Check again on next frame
      };

      check();
    });
  };

  const handleRemoteSubscription = useCallback(async (userId: string, trackName: string, canvas: HTMLCanvasElement) => {

    if (subscriptionsRef.current.has(userId)) return;

    try {
      console.log(`[App] Starting subscription for user ${userId} on track ${trackName}`);
      subscriptionsRef.current.add(userId);

      // Call the API function we just wrote
      const cleanup = await subscribeToPeer(trackName, canvas);
      // Store cleanup
      subscriptionCleanupsRef.current[userId] = cleanup;

    } catch (err) {
      console.error(`[App] Failed to subscribe to ${userId}:`, err);
      subscriptionsRef.current.delete(userId);
    }
  }, []);

  useEffect(() => {
    // Only run if we are in a room, have a user ID, and haven't initialized yet
    if (roomState?.roomId && roomState?.userId && !publisherSessionInitialized.current) {
      const init = async () => {
        try {
          console.log('[App] Initializing Publisher Session...');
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
    if (typeof WebTransport === 'undefined') {
      setIsWebTransportSupported(false)
    } else {
      setIsWebTransportSupported(true)
    }
  }, [])

  // Auto-subscribe to relay once when app loads
  useEffect(() => {
    const autoSubscribe = async () => {
      if (!hasAutoSubscribedRef.current && isWebTransportSupported) {
        try {
          await subscribeToDemo()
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
        // console.log(
        //   `[App] cleanupBuffer: removing fully old range [${removeStart.toFixed(2)}, ${removeEnd.toFixed(2)}], mainStart=${mainStart.toFixed(2)}`
        // )
      }

      else if (last.start >= mainEnd) {
        removeStart = last.start
        removeEnd = last.end
        // console.log(
        //   `[App] cleanupBuffer: removing fully future range [${removeStart.toFixed(2)}, ${removeEnd.toFixed(2)}], mainEnd=${mainEnd.toFixed(2)}`
        // )
      }
      else {
        if (first.start < mainStart && first.end > mainStart) {
          removeStart = first.start
          removeEnd = mainStart
          // console.log(
          //   `[App] cleanupBuffer: trimming old tail [${removeStart.toFixed(2)}, ${removeEnd.toFixed(2)}] from [${first.start.toFixed(2)}, ${first.end.toFixed(2)}]`
          // )
        } else if (last.start < mainEnd && last.end > mainEnd) {
          removeStart = mainEnd
          removeEnd = last.end
          // console.log(
          //   `[App] cleanupBuffer: trimming future head [${removeStart.toFixed(2)}, ${removeEnd.toFixed(2)}] from [${last.start.toFixed(2)}, ${last.end.toFixed(2)}]`
          // )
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
        console.log(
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
      console.log(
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
              console.log(`[App] [Sync] Clearing MSE buffer [${start.toFixed(2)}, ${end.toFixed(2)}]`)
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

      console.log(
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
      console.log(
        `[App] [Sync] Steering nextGroup from ${nextGroupRef.current} -> ${desiredStart} (targetGroup=${targetGroup})`
      )
      nextGroupRef.current = desiredStart
    }

    // If we are oddly far ahead of the sync window (e.g. after forward over-fetch),
    // optionally clamp back inside the window as well:
    if (nextGroupRef.current > desiredEnd) {
      console.log(
        `[App] [Sync] Clamping nextGroup from ${nextGroupRef.current} -> ${desiredEnd} (targetGroup=${targetGroup})`
      )
      nextGroupRef.current = desiredEnd
    }
  }, [settings.syncMaxAllowedDriftMs, userRole, settings.fetchAheadSeconds, settings.groupsPerSecond])


  const { syncDelta, downloadDeltaLogs } = useSyncPlayback({
    syncService,
    role: userRole,
    videoRef,
    syncConfig,
    timeToGroup,
    timeToObject,
    onSyncRequired: handleSyncRequired,
    isIndependentMode,
  })

  // ============ SYNC & ROOM MANAGEMENT ============

  // Initialize sync service (only once, not dependent on syncConfig changes)
  useEffect(() => {
    const service = new SyncPlayService(DEFAULT_SYNC_CONFIG)
    setSyncService(service)

    service.connect().then(() => {
      //console.log('[App] Connected to sync server, requesting config and rooms')
      service.requestConfig()
      service.requestRoomsList()
    }).catch((error) => {
      console.error('[App] Failed to connect to sync server:', error)
    })

    service.onRoomState((state) => {
      //console.log('[App] Room state received:', state)
      setRoomState(state)
      setUserRole(state.role)
      setIsConnected(true)

      if (state.role === 'follower' && state.currentPlaybackState) {
        //console.log(`[App] Follower joining: saving initial playback state ${state.currentPlaybackState.timestamp.toFixed(2)}s`)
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
      //console.log('[App] Rooms list received:', response.rooms)
      setRooms(response.rooms)
    })

    service.onConfig((response) => {
      //console.log('[App] Server config received:', response.config)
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
      console.log('[App] ✌️ User Left:', message.userId);

      // 1. Clean up Video/Audio Subscription
      const cleanup = subscriptionCleanupsRef.current[message.userId];
      if (cleanup) {
        console.log(`[App] Cleaning up subscriptions for ${message.userId}`);
        cleanup();
        delete subscriptionCleanupsRef.current[message.userId];
      }
      subscriptionsRef.current.delete(message.userId);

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
            console.log('[App] You have been promoted to Leader!');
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

    try {
      setRequestState({ isLoading: true, error: null })

      const video = serverConfig.videoCatalog.find(v => v.id === videoId)
      const trackName = video?.trackName || 'moqtail/demo'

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

      syncService.joinRoom(roomId, role, userName, trackName)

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

      await handleJoinRoomClick(role)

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
    //console.log('[App] Leaving room...')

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

    setUserRole(null)
    setRoomState(null)
    setIsIndependentMode(false)

    // Disconnect and reconnect to properly leave the room on the server
    // disconnect() will close the WebSocket, which triggers the server's disconnect handler
    // This removes the user from the room and broadcasts the update
    if (syncService) {
      syncService.disconnect()
      // Reconnect after a short delay
      setTimeout(() => {
        syncService.connect().then(() => {
          //console.log('[App] Reconnected after leaving room')
          handleRequestConfig()
          handleRequestRooms()
        }).catch(err => {
          console.error('[App] Failed to reconnect:', err)
        })
      }, 100)
    }

    // Navigate back to lobby
    setCurrentPage('lobby')
    setCurrentRoomId(null)
  }, [videoUrl, syncService, handleRequestConfig, handleRequestRooms])

  const handleToggleIndependentMode = useCallback(() => {
    if (userRole !== 'follower') return

    setIsIndependentMode(prev => {
      const newMode = !prev
      //console.log(`[App] Follower ${newMode ? 'entering' : 'exiting'} independent mode`)

      if (!newMode) {
        // When re-syncing, immediately sync to leader's current position
        const video = videoRef.current
        if (video && leaderPositionRef.current) {
          console.log(`[App] Re-syncing to leader position: ${leaderPositionRef.current.time.toFixed(2)}s`)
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

    console.log(`[App] Sending media update: camera=${targetCamera}, mic=${targetMic}, videoTrack=${videoTrackNameRef.current}, audioTrack=${audioTrackNameRef.current}`)
    syncService.sendMessage(message)
  }, [syncService, roomState, isCameraOn, isMicOn])

  const handleToggleCamera = useCallback(async () => {
    if (!currentRoomId || !roomState?.userId) return

    try {
      if (isCameraOn) {
        // Stop camera
        if (videoPublisherRef.current) {
          await videoPublisherRef.current.stop()
          videoPublisherRef.current = null
        }

        // Stop video track only
        if (localStreamRef.current) {
          localStreamRef.current.getVideoTracks().forEach(track => {
            track.stop();
          })
        }

        // Clear local video preview
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = null
        }

        videoTrackNameRef.current = null
        setIsCameraOn(false)
        console.log('[App] Camera stopped')
        // Send update with explicit states - pass current mic state to avoid stale closure
        const currentMicState = isMicOn;
        setTimeout(() => sendMediaStateUpdate(false, currentMicState), 100)
      } else {
        // Start camera - connect to relay with dedicated publisher client
        const publisherClient = await connectToRelayForPublishing(window.appSettings.relayUrl)

        // Get video stream (keep audio if already active)
        let stream = localStreamRef.current
        if (!stream || stream.getVideoTracks().length === 0 || stream.getVideoTracks()[0].readyState === 'ended') {
          stream = await getUserMediaStream(true, isMicOn)
          localStreamRef.current = stream
        }

        // Set local video preview
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream
        }

        // Generate track name and start publishing
        const trackPath = generateTrackName(currentRoomId, roomState.userId, 'video')
        videoTrackNameRef.current = trackPath
        videoPublisherRef.current = await startVideoPublisher(publisherClient, stream, trackPath)

        setIsCameraOn(true)
        // Send update with explicit states - pass current mic state to avoid stale closure
        const currentMicState = isMicOn;
        setTimeout(() => sendMediaStateUpdate(true, currentMicState), 100)
        console.log('[App] Camera started, publishing to:', trackPath)
      }

      // Send media state update after state change
      // setTimeout(() => sendMediaStateUpdate(), 100)
    } catch (error) {
      console.error('[App] Error toggling camera:', error)
    }
  }, [currentRoomId, roomState?.userId, isCameraOn, isMicOn, sendMediaStateUpdate])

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
        console.log('[App] Microphone stopped')
        // Send update with explicit states - pass current camera state to avoid stale closure
        const currentCameraState = isCameraOn;
        setTimeout(() => sendMediaStateUpdate(currentCameraState, false), 100)
      } else {
        // Start mic - connect to relay with dedicated publisher client
        const publisherClient = await connectToRelayForPublishing(window.appSettings.relayUrl)

        // Get audio stream (keep video if already active)
        let stream = localStreamRef.current
        if (!stream || stream.getAudioTracks().length === 0) {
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
        console.log('[App] Microphone started, publishing to:', trackPath)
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
      // 1. Update roomState.users so it stays in sync
      setRoomState(currentState => {
        if (!currentState) return currentState;
        return {
          ...currentState,
          users: currentState.users.map(u =>
            u.id === update.userId
              ? {
                ...u,
                isCameraOn: update.isCameraOn,
                isMicOn: update.isMicOn,
                videoTrackName: update.videoTrackName,
                audioTrackName: update.audioTrackName,
              }
              : u
          )
        };
      });

      // 2. Update participants React State (UI)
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

      const trackName = update.videoTrackName || `moqtail/${roomState?.roomId}/${update.userId}/video`;

      const isRemoteUser = update.userId !== roomState?.userId;
      // 2. Handle Video Subscription Logic
      if (update.isCameraOn && isRemoteUser && trackName) {
        // Only subscribe if we don't already have an active video subscription
        if (!subscriptionCleanupsRef.current[update.userId]) {
          setTimeout(async () => {
            const canvas = remoteCanvasRefs.current[update.userId];

            // Pass the track name from the update message!
            if (canvas && trackName) {
              await handleRemoteSubscription(update.userId, trackName, canvas);
            }
          }, 50);
        }
      } else if (!update.isCameraOn) {
        const cleanup = subscriptionCleanupsRef.current[update.userId];
        if (cleanup) {
          console.log(`[App] Camera OFF for ${update.userId} - Unsubscribing...`);
          cleanup(); // <--- Kill the subscription
          delete subscriptionCleanupsRef.current[update.userId]; // <--- Clear the ref so we can sub again later
          // CRITICAL FIX: Clear the ID from the Set so we can subscribe again later!
          subscriptionsRef.current.delete(update.userId);
        }
      }

      // Handle Audio Subscription (separate from video logic)
      const audioTrackName = update.audioTrackName || `watchparty/${roomState?.roomId}/${update.userId}/audio`;
      console.log(`[App] Audio check - update.audioTrackName: "${update.audioTrackName}", final: "${audioTrackName}", userId: ${update.userId}`);
      if (update.isMicOn && isRemoteUser && audioTrackName) {
        // Only subscribe if we don't already have an active subscription
        if (!audioSubscriptionCleanupsRef.current[update.userId]) {
          console.log(`[App] Mic ON for ${update.userId} - Subscribing to audio...`);
          subscribeToAudioDatagrams(audioTrackName)
            .then((cleanup) => {
              audioSubscriptionCleanupsRef.current[update.userId] = cleanup;
              console.log(`[App] Audio subscription active for ${update.userId}`);
            })
            .catch((e) => {
              console.error(`[App] Failed to subscribe to audio for ${update.userId}:`, e);
            });
        }
      } else {
        // Mic is OFF - cleanup audio subscription
        const audioCleanup = audioSubscriptionCleanupsRef.current[update.userId];
        if (audioCleanup) {
          console.log(`[App] Mic OFF for ${update.userId} - Unsubscribing from audio...`);
          audioCleanup();
          delete audioSubscriptionCleanupsRef.current[update.userId];
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [syncService, roomState]);

  useEffect(() => {
    if (!roomState || !roomState.users || !roomState.roomId) return;

    roomState.users.forEach(user => {
      if (user.id === roomState.userId) return;

      // The Safety Check
      if (!chatSubscriptionsRef.current.has(user.id)) {

        // Subscribe & Mark
        chatSubscriptionsRef.current.add(user.id);

        const chatTrack = `watchparty/${roomState.roomId}/${user.id}/text`;
        console.log('[App] Auto-subscribing to chat for:', user.name);

        const performSubscribe = async (attemptsLeft: number) => {
          try {
            await subscribeToChat(chatTrack, (text) => {
              setChatHistory(prev => [...prev, {
                sender: user.name,
                text: text,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              }]);
            });
            console.log(`[App] Chat subscription success for ${user.name}`);
          } catch (e) {
            console.warn(`[App] Failed to sub to chat for ${user.name}. Attempts left: ${attemptsLeft}`, e);

            if (attemptsLeft > 0) {
              // Retry delay (keep this at 500ms for subsequent fails)
              setTimeout(() => performSubscribe(attemptsLeft - 1), 500);
            } else {
              chatSubscriptionsRef.current.delete(user.id);
            }
          }
        };

        setTimeout(() => performSubscribe(5), 50);
      }
      if (user.isCameraOn && !subscriptionsRef.current.has(user.id)) {
        console.log('[App] User has camera ON. Waiting for canvas to subscribe:', user.name);

        // Use the helper to wait until the DOM is actually ready
        waitForCanvas(user.id)
          .then(async (canvas) => {
            const trackName = user.videoTrackName || `watchparty/${roomState.roomId}/${user.id}/video`;
            if (trackName) {
              await handleRemoteSubscription(user.id, trackName, canvas);
            }
          })
          .catch((e) => {
            console.warn(`[App] Could not auto-sub to video for ${user.name}:`, e);
          });
      }
    });

  }, [roomState, participants]);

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
      console.log('[App] Local video preview attached')
    }
  }, [isCameraOn])

  const handleJoinRoomClick = async (role: UserRole) => {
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

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('MediaSource initialization timeout'));
        }, 10000);

        ms.addEventListener('sourceopen', async () => {
          try {
            clearTimeout(timeout);
            const sb = ms.addSourceBuffer(MSE_MIME);
            sourceBufferRef.current = sb;

            sb.addEventListener('updateend', () => {
              appendingRef.current = false;
              maybeAppendNext();
            });

            const initData = await requestInitWithMOQ();
            enqueueAppend(initData);
            bufferedRangesRef.current.add(0);

            setRequestState((prev) => ({ ...prev, isLoading: false }));

            resolve();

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
                    console.log(`[App] [Follower] Initial jump to leader position: nextGroup ${nextGroupRef.current} → ${jumpToGroup} (leader at group ${currentGroup})`);
                    nextGroupRef.current = jumpToGroup;
                    hasJumpedAheadRef.current = true;
                  }

                  // If nextGroup is far behind (e.g. after a user seek), skip ahead
                  const desiredMin = Math.max(1, currentGroup - 1)
                  if (nextGroupRef.current < desiredMin) {
                    console.log(`[App] Skipping ahead: nextGroup ${nextGroupRef.current} -> ${desiredMin}`)
                    nextGroupRef.current = desiredMin
                  }

                  // Fetch a small batch starting from nextGroup
                  const targetGroup = nextGroupRef.current;
                  const endGroup = Math.min(targetGroup + 5, maxGroupToFetch);

                  if (!isRangeBuffered(targetGroup, endGroup)) {
                    console.log(`[App] Fetching groups ${targetGroup} to ${endGroup}`);

                    try {
                      await fetchRangeStreamingWithMOQ(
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

  const handleSendMessage = useCallback(() => {
    if (!chatMessage.trim() || !roomState) return;

    // 1. Send via MOQT
    sendChatMessage(roomState.roomId, roomState.userId, chatMessage);

    // 2. Add to local UI immediately
    setChatHistory(prev => [...prev, {
      sender: 'You',
      text: chatMessage,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }]);

    setChatMessage('');
  }, [chatMessage, roomState]);

  // ============ VIDEO EVENT HANDLERS ============

  const handleSeeking = useCallback(async () => {
    if (userRole === 'follower' && !isIndependentMode) {
      return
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
        console.log(`[App] Fetching groups ${startGroup} to ${endGroup} for seek`)
        nextGroupRef.current = startGroup
        // Advance nextGroup immediately to avoid the streaming loop fetching overlapping ranges
        nextGroupRef.current = Math.max(nextGroupRef.current, endGroup + 1)

        const fragmentData = await requestFragmentRangeBodyWithMOQ({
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
      console.log(`[App] Seek target already buffered`)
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

    //console.log('[App] Attaching video event listeners')
    video.addEventListener('seeking', handleSeeking)
    video.addEventListener('timeupdate', handleTimeUpdate)

    return () => {
      //console.log('[App] Removing video event listeners')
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

      //console.log(`[App] Applying initial playback state for follower: ${initialState.timestamp.toFixed(2)}s, playing: ${initialState.isPlaying}`)

      video.currentTime = initialState.timestamp

      if (initialState.isPlaying) {
        // For playing video, wait for enough data to be buffered before playing
        const tryPlay = () => {
          if (video.readyState >= 3) { // HAVE_FUTURE_DATA or better
            //console.log('[App] Enough data buffered, starting playback')
            video.play().catch((error) => {
              console.error('[App] Error starting playback:', error)
            })
          } else {
            //console.log('[App] Waiting for more data before playing...')
            video.addEventListener('canplay', () => {
              //console.log('[App] Can play event fired, starting playback')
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
        //console.log('[App] Video is paused, frame will load on seek')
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

  // Auto-play for leader after joining
  useEffect(() => {
    const video = videoRef.current
    if (!video || !videoUrl || userRole !== 'leader') return

    const autoPlay = () => {
      // Wait for enough data to be buffered
      const checkBufferAndPlay = () => {
        if (video.readyState >= 2) { // HAVE_FUTURE_DATA or better
          //console.log(`[App] Leader auto-playing after ${settings.autoPlayDelayMs}ms`)
          setTimeout(() => {
            video.play().catch((error) => {
              console.error('[App] Auto-play failed:', error)
            })
          }, settings.autoPlayDelayMs)
        } else {
          //console.log('[App] Waiting for data before auto-play...')
          video.addEventListener('canplay', () => {
            //console.log('[App] Can play event, scheduling auto-play')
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
  }, [videoUrl, userRole, settings.autoPlayDelayMs])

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
              <h1 className="mp4-requester-title">SyncPlay: Synchronized VoD with MOQ</h1>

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
                disabled={requestState.isLoading || !syncService || !isWebTransportSupported}
              />
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Sync Status Display with integrated controls */}
          {roomState && !isIndependentMode && (
            <div style={{
              marginBottom: '20px',
              padding: '15px',
              backgroundColor: '#f8f9fa',
              borderRadius: '8px',
              border: '1px solid #dee2e6',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}>
              <div style={{ flex: '1', minWidth: '200px' }}>
                <SyncStatusIndicator
                  role={userRole!}
                  roomId={roomState.roomId}
                  leaderName={roomState.leaderName}
                  totalUsers={roomState.totalUsers}
                  syncDelta={userRole === 'follower' ? syncDelta : undefined}
                  isConnected={isConnected}
                  deltaThreshold={userRole === 'follower' ? syncConfig.deltaThresholdSeconds : undefined}
                  onDeltaThresholdChange={(newMs) => {
                    setSyncConfig(prev => ({
                      ...prev,
                      deltaThresholdSeconds: newMs / 1000,
                    }));
                  }}
                  minDriftMs={settings.syncMinAllowedDriftMs}
                  maxDriftMs={settings.syncMaxAllowedDriftMs}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {userRole === 'follower' && (
                  <>
                    <button
                      type="button"
                      onClick={handleToggleIndependentMode}
                      className="mp4-requester-button"
                      style={{
                        backgroundColor: '#577B9F',
                        margin: 0
                      }}
                    >
                      Standalone Playback
                    </button>
                    <button
                      type="button"
                      onClick={downloadDeltaLogs}
                      className="mp4-requester-button"
                      style={{
                        backgroundColor: '#17a2b8',
                        margin: 0
                      }}
                    >
                      Download Logs
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleLeaveRoom}
                  className="mp4-requester-button"
                  style={{ backgroundColor: '#dc3545', margin: 0 }}
                >
                  Leave Room
                </button>
              </div>
            </div>
          )}

          {/* Independent mode controls */}
          {isIndependentMode && (
            <div style={{
              marginTop: '10px',
              marginBottom: '20px',
              padding: '15px',
              backgroundColor: '#fff3cd',
              borderRadius: '8px',
              border: '1px solid #ffc107',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}>
              <div style={{ flex: '1', minWidth: '200px', color: '#856404' }}>
                <strong>Standalone Playback Mode</strong>
                <p style={{ margin: '5px 0 0 0', fontSize: '0.9em', color: '#856404' }}>
                  You are playing independently from the leader
                </p>
              </div>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleToggleIndependentMode}
                  className="mp4-requester-button"
                  style={{
                    backgroundColor: '#28a745',
                    margin: 0
                  }}
                >
                  Re-Sync with Leader
                </button>
                <button
                  type="button"
                  onClick={handleLeaveRoom}
                  className="mp4-requester-button"
                  style={{ backgroundColor: '#dc3545', margin: 0 }}
                >
                  Leave Room
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {requestState.error && (
        <div className="mp4-requester-error">
          Error: {requestState.error}
        </div>
      )}

      {requestState.isLoading && (
        <div style={{ marginTop: '20px', textAlign: 'center' }}>
          Loading video...
        </div>
      )}

      {videoUrl && (
        <div className="mp4-requester-video-container">
          <video
            ref={videoRef}
            controls={userRole === 'leader' || (userRole === 'follower' && isIndependentMode)}
            className="mp4-requester-video"
            src={videoUrl}
            onContextMenu={(e) => e.preventDefault()}
          />

          {/* Custom volume control for synced followers */}
          {userRole === 'follower' && !isIndependentMode && (
            <div
              onMouseEnter={() => setShowVolumeControl(true)}
              onMouseLeave={() => setShowVolumeControl(false)}
              style={{
                position: 'absolute',
                bottom: '10px',
                right: '10px',
                padding: '8px 12px',
                borderRadius: '4px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                zIndex: 10,
                transition: 'width 0.2s ease',
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="white"
                style={{ cursor: 'pointer', minWidth: '20px' }}
              >
                {volume === 0 ? (
                  // Muted icon
                  <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                ) : (
                  // High volume icon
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
                  style={{
                    width: '80px',
                    cursor: 'pointer',
                  }}
                />
              )}
            </div>
          )}

          {/* Playback Info Toggle Icon */}
          <div
            onClick={() => setShowPlaybackInfo(!showPlaybackInfo)}
            title="Playback Details"
            style={{
              position: 'absolute',
              top: '10px',
              left: '10px',
              width: '32px',
              height: '32px',
              backgroundColor: showPlaybackInfo ? '#577B9F' : 'rgba(0, 0, 0, 0.6)',
              color: 'white',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              fontSize: '18px',
              fontWeight: 'bold',
              fontFamily: 'serif',
              transition: 'all 0.2s ease',
              border: '2px solid rgba(255, 255, 255, 0.3)',
              zIndex: 10
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = showPlaybackInfo ? '#577B9F' : 'rgba(0, 0, 0, 0.8)'
              e.currentTarget.style.transform = 'scale(1.1)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = showPlaybackInfo ? '#577B9F' : 'rgba(0, 0, 0, 0.6)'
              e.currentTarget.style.transform = 'scale(1)'
            }}
          >
            i
          </div>

          {/* Playback Info Overlay */}
          {showPlaybackInfo && (() => {
            const minutes = Math.floor(currentTime / 60)
            const seconds = Math.floor(currentTime % 60)
            const formattedTime = `${minutes}:${seconds.toString().padStart(2, '0')}`

            return (
              <div style={{
                position: 'absolute',
                top: '50px',
                left: '10px',
                padding: '12px 16px',
                backgroundColor: 'rgba(0, 0, 0, 0.75)',
                color: 'white',
                borderRadius: '6px',
                fontFamily: 'monospace',
                fontSize: '0.85em',
                pointerEvents: 'none',
                maxWidth: '300px',
                backdropFilter: 'blur(4px)'
              }}>
                <div style={{ fontWeight: 'bold', marginBottom: '8px', borderBottom: '1px solid rgba(255,255,255,0.3)', paddingBottom: '4px' }}>
                  Playback Statistics
                </div>
                <div style={{ display: 'grid', gap: '4px' }}>
                  <div>Time: {formattedTime} ({currentTime.toFixed(3)}s)</div>
                  <div>Current MOQ Group: {currentGroup}</div>
                  <div>Current MOQ Object: {currentObject}</div>
                  <div>Total Buffered Groups: {bufferedRangesRef.current.size} groups</div>
                </div>
              </div>
            )
          })()}
        </div>
      )}

      {/* Participant Video Grid - Watch Party */}
      {videoUrl && (
        <div className="participant-grid">
          <h3 className="participant-grid-title">Partiers</h3>
          <div className="participant-videos">
            {/* Remote Participants */}
            {participants.filter(p => !p.isLocal).map(participant => (
              <div key={participant.id} className="participant-card">
                <div className="participant-video-placeholder">
                  {participant.isCameraOn ? (
                    <>
                      <canvas
                        ref={(el) => {
                          // Store the canvas reference in our map
                          remoteCanvasRefs.current[participant.id] = el
                        }}
                        className="participant-video-feed"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      <span className="participant-live-indicator">● LIVE</span>
                    </>
                  ) : (
                    <>
                      <div className="participant-avatar">👤</div>
                      <span className="participant-status">Camera Off</span>
                    </>
                  )}
                </div>
                <div className="participant-info">
                  <span className="participant-name">{participant.name}</span>
                  <span className={`participant-badge ${participant.isMicOn ? '' : 'participant-badge-muted'}`}>
                    {participant.isMicOn ? 'Watching' : 'Muted'}
                  </span>
                </div>
                <div className="participant-controls">
                  <button
                    className="participant-control-btn"
                    title={participant.isMicOn ? "Mute for me" : "Unmute for me"}
                  >
                    {participant.isMicOn ? '🔊' : '🔇'}
                  </button>
                </div>
              </div>
            ))}

            {/* Self (You) - Always shown last */}
            {participants.filter(p => p.isLocal).map(localUser => (
              <div key={localUser.id} className="participant-card participant-card-self">
                <div className={`participant-video-placeholder ${isCameraOn ? 'participant-video-live' : ''}`}>
                  {isCameraOn ? (
                    <>
                      <video
                        ref={localVideoRef}
                        className="participant-video-feed"
                        autoPlay
                        muted
                        playsInline
                        poster=""
                      />
                      <span className="participant-live-indicator">● LIVE</span>
                    </>
                  ) : (
                    <>
                      <div className="participant-avatar">👤</div>
                      <span className="participant-status">Camera Off</span>
                    </>
                  )}
                </div>
                <div className="participant-info">
                  <span className="participant-name">{localUser.name} (You)</span>
                  <span className="participant-badge participant-badge-you">You</span>
                </div>
                <div className="participant-controls participant-controls-self">
                  <button
                    className={`participant-control-btn ${isMicOn ? 'active' : ''}`}
                    title={isMicOn ? "Turn off microphone" : "Turn on microphone"}
                    onClick={handleToggleMic}
                  >
                    {isMicOn ? '🎤' : '🔇'}
                  </button>
                  <button
                    className={`participant-control-btn ${isCameraOn ? 'active' : ''}`}
                    title={isCameraOn ? "Turn off camera" : "Turn on camera"}
                    onClick={handleToggleCamera}
                  >
                    {isCameraOn ? '📷' : '📷'}
                  </button>
                </div>
              </div>
            ))}

            {/* Show placeholder cards if less than 4 participants */}
            {participants.length < 4 && Array.from({ length: 4 - participants.length }).map((_, index) => (
              <div key={`placeholder-${index}`} className="participant-card participant-card-empty">
                <div className="participant-video-placeholder">
                  <div className="participant-avatar" style={{ opacity: 0.3 }}>👤</div>
                  <span className="participant-status" style={{ opacity: 0.5 }}>Waiting...</span>
                </div>
                <div className="participant-info">
                  <span className="participant-name" style={{ opacity: 0.5 }}>Empty Seat</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {currentPage === 'room' && (
        <>
          {/* Chat Toggle Button */}
          <button
            className="fixed bottom-4 right-4 z-50 p-3 bg-blue-600 rounded-full text-white shadow-lg"
            onClick={() => setIsChatOpen(!isChatOpen)}
          >
            💬
          </button>

          {/* Chat Sidebar */}
          {isChatOpen && (
            <div className="fixed right-0 top-0 h-full w-80 bg-gray-900 border-l border-gray-700 flex flex-col z-40 shadow-xl">
              {/* Header */}
              <div className="p-4 border-b border-gray-700 flex justify-between items-center text-white">
                <h3 className="font-semibold">Chat</h3>
                <button onClick={() => setIsChatOpen(false)} className="text-gray-400 hover:text-white">✕</button>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {chatHistory.map((msg, i) => (
                  <div key={i} className={`flex flex-col ${msg.sender === 'You' ? 'items-end' : 'items-start'}`}>
                    <div className="flex items-center space-x-2 mb-1">
                      <span className="text-xs font-bold text-gray-400">{msg.sender}</span>
                      <span className="text-xs text-gray-500">{msg.time}</span>
                    </div>
                    <div className={`px-3 py-2 rounded-lg text-sm max-w-[90%] break-words ${msg.sender === 'You' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-200'
                      }`}>
                      {msg.text}
                    </div>
                  </div>
                ))}
              </div>

              {/* Input */}
              <div className="p-4 border-t border-gray-700">
                <div className="flex space-x-2">
                  <input
                    type="text"
                    value={chatMessage}
                    onChange={(e) => setChatMessage(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                    placeholder="Type a message..."
                    className="flex-1 bg-gray-800 text-white border border-gray-600 rounded-lg px-3 py-2 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    onClick={handleSendMessage}
                    className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-lg"
                  >
                    Send
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

    </div>
  )
}

export default App