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
import { useEffect, useRef, useState } from 'react';
import { CgSpinner } from 'react-icons/cg';
import { VolumeX } from 'lucide-react';
import { abr } from '@moqtail/plugin-abr';
import { liveBuffer, type PlayerState } from 'moqtail/player';
import type { MOQtailClient } from 'moqtail/client';
import type { MOQtailVideoElement } from 'moqtail/player/component';
import ResearchOverlay from '@/components/ResearchOverlay';
import { Button } from '@/components/ui/button';
import { useRoomRole } from '@/hooks/use-room-role';
import { channelById, DEFAULT_CHANNEL_ID } from '@/lib/channels';
import { catalogUrl } from '@/lib/msf';
import { party } from '@/lib/party/session';
import { setPlayerElement } from '@/lib/player-element';
import '@/lib/videojs';
import { useAppDispatch, useAppSelector } from '@/store';
import { setConnectionLost, setPlayerStatus } from '@/store/playerSlice';

/** States in which the big spinner covers the video. */
const LOADING: readonly PlayerState[] = ['idle', 'connecting', 'ready', 'reconnecting'];

/** The video rendition playing now, as "1280x720 · 2.0 Mbps". */
function activeRendition(video: MOQtailVideoElement): string | null {
  const r = video.activeVideoRendition;
  if (!r) return null;
  const size = r.width && r.height ? `${r.width}x${r.height}` : null;
  const rate = r.bitrate ? `${(r.bitrate / 1e6).toFixed(1)} Mbps` : null;
  return [size, rate].filter(Boolean).join(' · ') || null;
}

/** Plays `src` on a new player, with `liveBuffer` and `abr` listed together: a list replaces the defaults. */
function load(
  video: MOQtailVideoElement,
  src: string,
  targetLatency: number,
  client: MOQtailClient | null,
) {
  // Cleared first, so the element always reloads, and never deep-compares the old and new client
  video.source = null;
  const plugins = [liveBuffer({ targetLatency }), abr()];
  video.source = { src, engine: { moqtail: { plugins, ...(client && { client }) } } };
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

  // Read by the load effect, so a latency change isn't one of its dependencies
  const targetLatencyRef = useRef(targetLatency);
  targetLatencyRef.current = targetLatency;

  // Element-level listeners: they outlive every player the element builds, and `video.on` only
  // hears the current player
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
    // A player on the room's session fails when that session drops; the session reconnects, and
    // the player loads again on the new one. Checked a tick later, once the session has heard.
    const lost = () =>
      setTimeout(() => {
        if (!party.reconnecting) dispatch(setConnectionLost(true));
      });
    const onError = () => {
      console.error('[player] element error', video.error);
      lost();
    };
    const onState = (next: PlayerState) => {
      dispatch(setPlayerStatus({ state: next }));
      if (next === 'error') lost();
    };
    const onPlayerError = (error: Error) => {
      console.error('[player] error', error);
      lost();
    };
    const onReconnecting = (attempt: number) =>
      console.warn(`[player] reconnecting (attempt ${attempt})`);
    video.on('statechange', onState);
    video.on('error', onPlayerError);
    video.on('reconnecting', onReconnecting);
    const renditions = video.videoRenditions;
    video.addEventListener('streamtypechange', onStreamType);
    video.addEventListener('volumechange', onVolume);
    video.addEventListener('error', onError);
    for (const type of ['activechange', 'addrendition', 'removerendition', 'change'] as const) {
      renditions.addEventListener(type, onRendition);
    }
    return () => {
      video.removeEventListener('streamtypechange', onStreamType);
      video.removeEventListener('volumechange', onVolume);
      video.removeEventListener('error', onError);
      for (const type of ['activechange', 'addrendition', 'removerendition', 'change'] as const) {
        renditions.removeEventListener(type, onRendition);
      }
      video.off('statechange', onState);
      video.off('error', onPlayerError);
      video.off('reconnecting', onReconnecting);
      // Leaving the page: the element destroys its player when `source` goes
      video.source = null;
      setPlayerElement(null);
    };
  }, [dispatch]);

  // A new relay or channel: a new player
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !relayUrl) return;
    const url = catalogUrl(relayUrl, namespace);
    // The room's session, when it's on this relay, so the tab opens one. Neither plugin has setup
    // parameters, which a shared client wouldn't send. The player never reconnects a shared
    // client: when that session ends, it fails along with the room, and Connection lost shows.
    const client = party.clientFor(relayUrl);
    dispatch(setPlayerStatus({ state: 'idle', streamType: 'unknown', rendition: null }));
    load(video, url, targetLatencyRef.current, client);
    // `load()` builds the player synchronously; it's undefined only when creating it threw, and
    // then the element reports the failure through its `error` event
    if (video.player) dispatch(setPlayerStatus({ state: video.player.state }));
  }, [relayUrl, namespace, dispatch]);

  // The room's session came back after dropping: a player that shared the old one plays on the new
  // one. (In a room, rejoining remounts the player anyway.)
  const lobbyStatus = useAppSelector(s => s.room.lobby.status);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !relayUrl || lobbyStatus !== 'ready') return;
    const shared = video.source?.engine?.moqtail?.client;
    const client = party.clientFor(relayUrl);
    if (!shared || !client || shared === client || !video.src) return;
    dispatch(setPlayerStatus({ state: 'idle', streamType: 'unknown', rendition: null }));
    load(video, video.src, targetLatencyRef.current, client);
  }, [lobbyStatus, relayUrl, dispatch]);

  // A new target latency applies while playing; the next load reads it from `targetLatencyRef`,
  // since a new `source` would reload now. The catalog's own target, when it sets one, still wins.
  useEffect(() => {
    const controller = videoRef.current?.player?.bufferController;
    if (controller) controller.targetLatency = targetLatency;
  }, [targetLatency]);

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
