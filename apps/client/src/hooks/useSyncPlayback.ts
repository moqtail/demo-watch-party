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

import { useEffect, useRef, useCallback, useState } from 'react';
import { SyncPlayService } from '../services/SyncPlayService';
import type {
  UserRole,
  SyncConfig,
  SyncUpdateMessage,
  PlaybackControlMessage,
} from '../types';

interface UseSyncPlaybackProps {
  syncService: SyncPlayService | null;
  role: UserRole | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  syncConfig: SyncConfig;
  timeToGroup: (time: number) => number;
  timeToObject: (time: number) => number;
  onSyncRequired?: (targetTime: number, targetGroup: number) => void;
  isIndependentMode?: boolean;
  isLive?: boolean;
}

export function useSyncPlayback({
  syncService,
  role,
  videoRef,
  syncConfig,
  timeToGroup,
  timeToObject,
  onSyncRequired,
  isIndependentMode: isDecoupledPlayback = false,
  isLive = false,
}: UseSyncPlaybackProps) {
  const lastSyncTimeRef = useRef<number>(0);
  const syncDeltaRef = useRef<number>(0);
  const [syncDelta, setSyncDelta] = useState<number>(0);
  const broadcastIntervalRef = useRef<number | null>(null);
  // Destructure config for clarity
  const { deadzoneSeconds, skipThresholdSeconds, pacingRate } = syncConfig;
  // We keep a ref to threshold just for logging or instant access in callbacks without dependency
  const skipThresholdRef = useRef<number>(skipThresholdSeconds);
  const deltaLogsRef = useRef<[number, number, number][]>([]);

  // Update the threshold ref whenever syncConfig changes
  useEffect(() => {
    skipThresholdRef.current = syncConfig.skipThresholdSeconds;
  }, [syncConfig.skipThresholdSeconds]);

  // Reset playback rate when role changes or decoupling happens
  useEffect(() => {
    const video = videoRef.current;
    if (video && (role === 'leader' || isDecoupledPlayback || isLive)) {
      video.playbackRate = 1.0;
    }
  }, [role, isDecoupledPlayback, isLive, videoRef]);

  const handleSyncUpdate = useCallback(
    (message: SyncUpdateMessage) => {
      const video = videoRef.current;
      if (!video || isDecoupledPlayback || isLive) return;

      const leaderTime = message.timestamp;
      const currentTime = video.currentTime;
      const delta = currentTime - leaderTime; // Signed: positive if ahead, negative if behind
      const absDelta = Math.abs(delta);

      syncDeltaRef.current = delta;
      setSyncDelta(delta);
      lastSyncTimeRef.current = Date.now();

      // --- 3-ZONE SYNC STRATEGY ---

      // Zone 3: SKIP (Hard Seek)
      const isSkip = absDelta > skipThresholdRef.current;

      // Zone 2: PACE (Variable Speed)
      const isPace = !isSkip && absDelta > deadzoneSeconds;

      // Zone 1: STAY (Deadzone)
      // Implicitly handled if !isSkip && !isPace

      deltaLogsRef.current.push([Date.now(), delta, isSkip ? 1 : 0]);

      if (onSyncRequired) {
        onSyncRequired(leaderTime, message.groupId);
      }

      // Logic for SKIP
      if (isSkip) {
        console.log(
          `[SyncPlayback] Zone 3 (SKIP): Δ ${delta.toFixed(3)}s > ${skipThresholdRef.current.toFixed(3)}s. Seeking to ${leaderTime.toFixed(3)}s`
        );
        video.currentTime = leaderTime;
        // Reset rate immediately after seeking so we don't drift again
        video.playbackRate = 1.0;
      }
      else if (isPace) {
        // Only adjust pace if we are actually playing
        if (!video.paused) {
          if (delta > 0) {
            // We are AHEAD -> Slow down
            const targetRate = Math.max(0.1, 1.0 - pacingRate); // Prevent negative rate
            if (Math.abs(video.playbackRate - targetRate) > 0.01) {
              console.log(`[SyncPlayback] Zone 2 (PACE): Ahead by ${delta.toFixed(3)}s. Slowing to ${targetRate.toFixed(2)}x`);
              video.playbackRate = targetRate;
            }
          } else {
            // We are BEHIND -> Speed up
            const MIN_BUFFER_FOR_SPEEDUP = 1.5;
            let bufferAhead = 0;
            const buffered = video.buffered;
            for (let i = 0; i < buffered.length; i++) {
              // Find the time range that contains the current playhead
              if (video.currentTime >= buffered.start(i) && video.currentTime <= buffered.end(i)) {
                bufferAhead = buffered.end(i) - video.currentTime;
                break;
              }
            }

            if (bufferAhead < MIN_BUFFER_FOR_SPEEDUP) {
              // Buffer is too empty to risk speeding up
              if (video.playbackRate !== 1.0) {
                console.log(`[SyncPlayback] Zone 2 (PACE): Want to speed up, but buffer low (${bufferAhead.toFixed(2)}s). Holding 1.0x`);
                video.playbackRate = 1.0;
              }
            }
            else {
              // Buffer is healthy, proceed with speed up
              const targetRate = 1.0 + pacingRate;
              if (Math.abs(video.playbackRate - targetRate) > 0.01) {
                console.log(`[SyncPlayback] Zone 2 (PACE): Behind by ${delta.toFixed(3)}s. Buffer OK (${bufferAhead.toFixed(2)}s). Speeding to ${targetRate.toFixed(2)}x`);
                video.playbackRate = targetRate;
              }
            }
          }
        }
      }
      else {
        if (video.playbackRate !== 1.0) {
          console.log(`[SyncPlayback] Zone 1 (STAY): Δ ${delta.toFixed(3)}s within deadzone. Resetting to 1.0x`);
          video.playbackRate = 1.0;
        }
      }

      if (message.isPlaying && video.paused) {
        //console.log('[SyncPlayback] Follower: Starting playback');
        video.play().catch((error) => {
          console.error('[SyncPlayback] Error starting playback:', error);
        });
      } else if (!message.isPlaying && !video.paused) {
        //console.log('[SyncPlayback] Follower: Pausing playback');
        video.pause();
        video.playbackRate = 1.0; // Reset rate on pause
      }
    },
    [videoRef, onSyncRequired, isDecoupledPlayback, isLive, deadzoneSeconds, pacingRate]
  );

  const handlePlaybackControl = useCallback(
    (message: PlaybackControlMessage) => {
      const video = videoRef.current;
      if (!video || isDecoupledPlayback || isLive) return;

      // console.log(`[SyncPlayback] Follower: Playback control - ${message.action}`);

      switch (message.action) {
        case 'play':
          if (video.paused) {
            video.play().catch((error) => {
              console.error('[SyncPlayback] Error starting playback:', error);
            });
          }
          break;

        case 'pause':
          if (!video.paused) {
            video.pause();
          }
          break;

        case 'seek':
          if (message.seekTarget !== undefined) {
            //     console.log(`[SyncPlayback] Follower: Seeking to ${message.seekTarget.toFixed(2)}s`);
            video.currentTime = message.seekTarget;

            if (onSyncRequired) {
              onSyncRequired(message.seekTarget, message.groupId);
            }
          }
          break;
      }
    },
    [videoRef, onSyncRequired, isDecoupledPlayback, isLive]
  );

  useEffect(() => {
    //console.log(`[SyncPlayback] Leader broadcast effect - syncService: ${!!syncService}, role: ${role}, video: ${!!videoRef.current}`);

    if (!syncService || role !== 'leader' || isLive) return;

    const broadcastPosition = () => {
      const video = videoRef.current;

      if (!video || !syncService.isConnected()) {
        return;
      }

      const currentTime = video.currentTime;
      const groupId = timeToGroup(currentTime);
      const objectId = timeToObject(currentTime);
      const isPlaying = !video.paused;

      //console.log(`[SyncPlayback] Leader: Broadcasting position t=${currentTime.toFixed(2)}s, g=${groupId}, playing=${isPlaying}`);
      syncService.sendSyncUpdate(currentTime, groupId, objectId, isPlaying);
    };

    broadcastIntervalRef.current = window.setInterval(
      broadcastPosition,
      syncConfig.leaderBroadcastIntervalMs
    );

    //console.log(`[SyncPlayback] Leader started broadcasting every ${syncConfig.leaderBroadcastIntervalMs}ms`);

    return () => {
      if (broadcastIntervalRef.current !== null) {
        clearInterval(broadcastIntervalRef.current);
        broadcastIntervalRef.current = null;
        //console.log('[SyncPlayback] Leader stopped broadcasting');
      }
    };
  }, [syncService, role, videoRef, syncConfig, timeToGroup, timeToObject, isLive]);

  useEffect(() => {
    if (!syncService || role !== 'leader' || !videoRef.current || isLive) return;

    const video = videoRef.current;

    const handlePlay = () => {
      if (!syncService.isConnected()) return;
      const currentTime = video.currentTime;
      const groupId = timeToGroup(currentTime);
      const objectId = timeToObject(currentTime);

      //console.log('[SyncPlayback] Leader: PLAY');
      syncService.sendPlaybackControl('play', currentTime, groupId, objectId);
    };

    const handlePause = () => {
      if (!syncService.isConnected()) return;
      const currentTime = video.currentTime;
      const groupId = timeToGroup(currentTime);
      const objectId = timeToObject(currentTime);

      //console.log('[SyncPlayback] Leader: PAUSE');
      syncService.sendPlaybackControl('pause', currentTime, groupId, objectId);
    };

    const handleSeeking = () => {
      if (!syncService.isConnected()) return;
      const currentTime = video.currentTime;
      const groupId = timeToGroup(currentTime);
      const objectId = timeToObject(currentTime);

      //console.log(`[SyncPlayback] Leader: SEEK to ${currentTime.toFixed(2)}s`);
      syncService.sendPlaybackControl('seek', currentTime, groupId, objectId, currentTime);
    };

    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('seeking', handleSeeking);

    return () => {
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('seeking', handleSeeking);
    };
  }, [syncService, role, videoRef, timeToGroup, timeToObject, isLive]);

  useEffect(() => {
    if (!syncService || role !== 'follower') return;

    const handleMessage = (message: SyncUpdateMessage | PlaybackControlMessage) => {
      if (message.type === 'sync-update') {
        handleSyncUpdate(message);
      } else if (message.type === 'playback-control') {
        handlePlaybackControl(message);
      }
    };

    const unsubscribe = syncService.onMessage((msg) => {
      if (msg.type === 'sync-update' || msg.type === 'playback-control') {
        handleMessage(msg as SyncUpdateMessage | PlaybackControlMessage);
      }
    });

    return unsubscribe;
  }, [syncService, role, handleSyncUpdate, handlePlaybackControl]);

  const downloadDeltaLogs = useCallback(() => {
    if (deltaLogsRef.current.length === 0) {
      alert('No sync logs to download');
      return;
    }

    const csvContent = "data:text/csv;charset=utf-8,"
      + deltaLogsRef.current.map(e => e.join(",")).join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `sync_deltas_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, []);

  return {
    syncDelta,
    downloadDeltaLogs,
  };
}
