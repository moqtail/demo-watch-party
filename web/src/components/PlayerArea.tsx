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
import { useCallback, useEffect, useRef, useState } from 'react';
import { CgSpinner } from 'react-icons/cg';
import { VolumeX } from 'lucide-react';
import { abr, liveBuffer, type PlayerState } from 'moqtail/player';
import type { MOQtailVideoElement } from 'moqtail/player/component';
import ResearchOverlay from '@/components/ResearchOverlay';
import { Button } from '@/components/ui/button';
import { useRoomRole } from '@/hooks/use-room-role';
import { channelById, DEFAULT_CHANNEL_ID } from '@/lib/channels';
import { catalogUrl } from '@/lib/msf';
import { setPlayerElement } from '@/lib/player-element';
import '@/lib/videojs';
import { useAppDispatch, useAppSelector } from '@/store';
import { setConnectionLost, setPlayerStatus } from '@/store/playerSlice';

/** States in which the big spinner covers the video. */
const LOADING: readonly PlayerState[] = ['idle', 'connecting', 'ready', 'reconnecting'];

/** The active video rendition the element lists, as "1280x720 · 2.0 Mbps". */
function activeRendition(video: MOQtailVideoElement): string | null {
  for (const r of video.videoRenditions) {
    // moqtail adds `active` to media-tracks' renditions; `selected` means "chosen", not "playing"
    if (!(r as { active?: boolean }).active) continue;
    const size = r.width && r.height ? `${r.width}x${r.height}` : null;
    const rate = r.bitrate ? `${(r.bitrate / 1e6).toFixed(1)} Mbps` : null;
    return [size, rate].filter(Boolean).join(' · ') || null;
  }
  return null;
}

/**
 * The one `<moqtail-video>` of the page, inside the Video.js skin. It stays mounted: switching
 * channels changes `src`, which makes the element destroy the old player and build a new one.
 */
export default function PlayerArea() {
  const dispatch = useAppDispatch();
  const videoRef = useRef<MOQtailVideoElement>(null);
  const relayUrl = useAppSelector(s => s.player.connection?.url);
  const channelId = useAppSelector(s => s.player.channelId);
  const targetLatency = useAppSelector(s => s.player.targetLatency);
  const state = useAppSelector(s => s.player.state);
  const connectionLost = useAppSelector(s => s.player.connectionLost);
  const streamType = useAppSelector(s => s.player.streamType);
  const inRoom = useRoomRole() !== null;
  const namespace = (channelById(channelId) ?? channelById(DEFAULT_CHANNEL_ID)!).namespace;
  const [muted, setMuted] = useState(true);

  // Read by `load`, so a latency change applies without being a dependency of the load effect
  const targetLatencyRef = useRef(targetLatency);
  targetLatencyRef.current = targetLatency;

  // Stops following the current player's events; replaced on every load
  const detachRef = useRef<() => void>(() => {});

  /** (Re)loads `src` with the current config, and follows the new player's events. */
  const load = useCallback(
    (video: MOQtailVideoElement, url: string) => {
      detachRef.current();
      detachRef.current = () => {};
      video.config = { plugins: [liveBuffer({ targetLatency: targetLatencyRef.current }), abr()] };
      dispatch(setPlayerStatus({ state: 'idle', streamType: 'unknown', rendition: null }));
      if (video.getAttribute('src') === url) video.load();
      else video.src = url;

      // `load()` builds the player synchronously; it's undefined only when creating it threw, and
      // then the element reports the failure through its `error` event
      const player = video.player;
      if (!player) return;
      // A replaced player still emits while it tears down: only the current one counts
      const current = () => video.player === player;
      const onState = (next: PlayerState) => {
        if (!current()) return;
        dispatch(setPlayerStatus({ state: next }));
        if (next === 'error') dispatch(setConnectionLost(true));
      };
      const onError = (error: Error) => {
        if (!current()) return;
        console.error('[player] error', error);
        dispatch(setConnectionLost(true));
      };
      const onReconnecting = (attempt: number) => {
        if (current()) console.warn(`[player] reconnecting (attempt ${attempt})`);
      };
      player.on('statechange', onState);
      player.on('error', onError);
      player.on('reconnecting', onReconnecting);
      dispatch(setPlayerStatus({ state: player.state }));
      detachRef.current = () => {
        player.off('statechange', onState);
        player.off('error', onError);
        player.off('reconnecting', onReconnecting);
      };
    },
    [dispatch],
  );

  // Element-level listeners: they outlive every player the element builds
  useEffect(() => {
    const video = videoRef.current!;
    setPlayerElement(video);
    // Set before the first `src`: the element reads `autoplay` when it builds a player
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;

    const onStreamType = () => dispatch(setPlayerStatus({ streamType: video.streamType }));
    const onRendition = () => dispatch(setPlayerStatus({ rendition: activeRendition(video) }));
    const onVolume = () => setMuted(video.muted);
    const onError = () => {
      console.error('[player] element error', video.error);
      dispatch(setConnectionLost(true));
    };
    const renditions = video.videoRenditions;
    video.addEventListener('streamtypechange', onStreamType);
    video.addEventListener('volumechange', onVolume);
    video.addEventListener('error', onError);
    for (const type of ['activechange', 'addrendition', 'removerendition', 'change']) {
      renditions.addEventListener(type, onRendition);
    }
    return () => {
      video.removeEventListener('streamtypechange', onStreamType);
      video.removeEventListener('volumechange', onVolume);
      video.removeEventListener('error', onError);
      for (const type of ['activechange', 'addrendition', 'removerendition', 'change']) {
        renditions.removeEventListener(type, onRendition);
      }
      // Leaving the page: the element destroys its player when `src` goes
      detachRef.current();
      video.removeAttribute('src');
      setPlayerElement(null);
    };
  }, [dispatch]);

  // A new relay or channel: a new player
  useEffect(() => {
    const video = videoRef.current;
    if (video && relayUrl) load(video, catalogUrl(relayUrl, namespace));
  }, [relayUrl, namespace, load]);

  // A new target latency: live streams restart with it, VOD keeps playing and uses it next load
  const firstLatency = useRef(true);
  useEffect(() => {
    if (firstLatency.current) {
      firstLatency.current = false;
      return;
    }
    const video = videoRef.current;
    if (video && relayUrl && video.streamType === 'live')
      load(video, catalogUrl(relayUrl, namespace));
  }, [targetLatency]); // only on a latency change: relay and channel changes go through the effect above

  const loading = LOADING.includes(state) && !connectionLost;

  return (
    // Stacked layout: as tall as a full-width 16:9 video (the Stage's px-6 is the 3rem), at most
    // 70% of the screen, so the controls and the room panel stay right under it. Side by side
    // (limitedHeight): whatever height the row leaves.
    <div
      className="limitedHeight:h-auto limitedHeight:min-h-0 limitedHeight:flex-1 relative flex h-[min(calc((100vw-3rem)*9/16),70dvh)] w-full shrink-0 items-center justify-center"
      style={{ containerType: 'size' }}
    >
      <div
        className="relative aspect-video overflow-hidden rounded-xl bg-black shadow-2xl"
        style={
          {
            width: 'min(100cqw, 100cqh * 16 / 9)',
            '--media-border-radius': '0.75rem',
          } as React.CSSProperties
        }
      >
        <moqtail-player>
          {/* In a room, nobody pauses live: the gate refuses it, and the skin hides the button */}
          <moqtail-skin
            className="block h-full w-full"
            data-no-pause={inRoom && streamType === 'live' ? '' : undefined}
          >
            <moqtail-video
              ref={videoRef}
              className="block h-full w-full"
              playsInline
              autoPlay
              muted
            />
          </moqtail-skin>
        </moqtail-player>
        <ResearchOverlay />
        {loading && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-white/80">
            <CgSpinner className="size-32 animate-spin" />
          </div>
        )}
        {muted && !loading && !connectionLost && (
          <Button
            size="sm"
            variant="secondary"
            className="absolute top-3 left-3 cursor-pointer text-xs shadow-md"
            onClick={() => {
              const video = videoRef.current;
              if (video) video.muted = false;
            }}
          >
            <VolumeX className="size-3.5" />
            Tap to unmute
          </Button>
        )}
      </div>
    </div>
  );
}
