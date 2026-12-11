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
import type { MOQtailVideoElement } from 'moqtail/player/component';
import { channelById } from '@/lib/channels';
import { sharedNow } from '@/lib/party/clock';
import { asApp, setControlGate, type ControlAction } from '@/lib/party/control';
import type { StateMsg } from '@/lib/party/messages';
import { expectedPosition, FollowerSync, type SyncStep } from '@/lib/party/sync';
import { getPlayerElement, onPlayerElement } from '@/lib/player-element';
import { store } from '@/store';
import { setStandalone, setSyncStatus } from '@/store/syncSlice';

/** How often a follower checks its drift between the leader's `state`s, ms. */
const SYNC_TICK_MS = 250;
/** Player states in which the video can be synced. */
const SYNCABLE = new Set(['ready', 'playing', 'paused', 'stalled', 'ended']);

export type PlaybackMode = 'off' | 'leader' | 'follower';

/** What the leader's `state` says about its player. */
export interface PlaybackSnapshot {
  content: string;
  playing: boolean;
  position: number;
  rate: number;
}

interface Hooks {
  /** The leader's player changed (play, pause, seek, rate): send `state` now. */
  onLocalChange(): void;
  /** A synced follower pressed a control: ask the leader. */
  onRequest(control: ControlAction): void;
  /** A follower took a sync step on a `state` it just received (Research logging). */
  onSample?(step: SyncStep): void;
}

/**
 * The room's side of the player. The leader reports its playback; a VOD follower holds its video
 * to the leader's `state` with the 3-zone rule, and its own presses become requests. Live has no
 * sync and no pause, for anyone. The VOD sync runs here in app code: moqtail only attaches its
 * buffer controller to live streams.
 */
export class RoomPlayback {
  #mode: PlaybackMode = 'off';
  /**
   * As leader: whether we chose to play. The browser also pauses on its own (Chrome pauses a
   * muted autoplaying video while its page is hidden); that pause isn't the leader's, so it is
   * neither reported to the room nor kept.
   */
  #playing = true;
  #leaderState: StateMsg | null = null;
  #sync = new FollowerSync();
  #timer: ReturnType<typeof setInterval> | null = null;
  #detach: (() => void) | null = null;
  #lastStatus: SyncStep | null = null;

  constructor(private readonly hooks: Hooks) {
    onPlayerElement(video => this.#attach(video));
    this.#attach(getPlayerElement());
  }

  get mode() {
    return this.#mode;
  }

  setMode(mode: PlaybackMode) {
    if (mode === this.#mode) return;
    this.#mode = mode;
    if (mode === 'leader') {
      const video = getPlayerElement();
      this.#playing = video ? !video.paused : true;
    }
    setControlGate(mode === 'off' ? null : control => this.#allow(control));
    if (mode === 'follower') {
      this.#timer ??= setInterval(() => this.#step(false), SYNC_TICK_MS);
      this.#step(false);
      return;
    }
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#stopSyncing();
    if (store.getState().sync.standalone) store.dispatch(setStandalone(false));
    if (mode === 'off') this.#leaderState = null;
  }

  /** The leader's latest `state`. */
  onLeaderState(state: StateMsg) {
    this.#leaderState = state;
    if (this.#mode === 'follower') this.#step(true);
  }

  /** Back to the leader right away (Re-Sync). */
  resync() {
    if (this.#mode === 'follower') this.#step(false);
  }

  /** The leader's playback, for its `state`; null before the player is there. */
  snapshot(): PlaybackSnapshot | null {
    const video = getPlayerElement();
    const channel = channelById(store.getState().player.channelId);
    if (!channel) return null;
    if (!video) return { content: channel.namespace, playing: false, position: 0, rate: 1 };
    return {
      content: channel.namespace,
      playing: (this.#mode === 'leader' ? this.#playing : !video.paused) && !video.ended,
      position: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      rate: video.playbackRate || 1,
    };
  }

  /** Applies an accepted request on the leader's player. */
  apply(control: ControlAction) {
    const video = getPlayerElement();
    if (!video || this.#mode !== 'leader') return;
    if (control.action !== 'seek') this.#playing = control.action === 'play';
    asApp(() => {
      if (control.action === 'play') video.play().catch(() => {});
      else if (control.action === 'pause') video.pause();
      else video.currentTime = control.position;
    });
  }

  #attach(video: MOQtailVideoElement | null) {
    this.#detach?.();
    this.#detach = null;
    if (!video) return;
    const onChange = () => {
      if (this.#mode === 'leader') this.hooks.onLocalChange();
    };
    // A pause the leader didn't choose (the browser hiding the page, media keys) is undone, and
    // so is any pause on live in a room
    const onPause = () => {
      const live = video.streamType === 'live';
      const unchosen = this.#mode === 'leader' && this.#playing && !video.ended;
      if ((this.#mode !== 'off' && live) || unchosen) asApp(() => video.play()).catch(() => {});
      else onChange();
    };
    // The element's autoplay plays without the gate, so a leader's play is taken as chosen here
    const onPlay = () => {
      if (this.#mode === 'leader') this.#playing = true;
      onChange();
    };
    const events = ['seeked', 'ratechange'];
    for (const type of events) video.addEventListener(type, onChange);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    this.#detach = () => {
      for (const type of events) video.removeEventListener(type, onChange);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
    };
  }

  /**
   * The control gate. Live: anything but pause. VOD: a leader or a standalone follower may do
   * anything; a synced follower may do what the leader's `state` already says (a play while the
   * leader plays, a small seek), and anything else is refused. Refused presses become a request, but
   * only with a user gesture behind them, so the element's own calls never ask the leader.
   */
  #allow(control: ControlAction): boolean {
    const allowed = this.#decide(control);
    // What the leader chooses through the controls is what the room is told
    if (allowed && this.#mode === 'leader' && control.action !== 'seek')
      this.#playing = control.action === 'play';
    return allowed;
  }

  #decide(control: ControlAction): boolean {
    const video = getPlayerElement();
    if (video?.streamType === 'live') return control.action !== 'pause';
    const state = this.#leaderState;
    if (this.#mode !== 'follower' || store.getState().sync.standalone || !state) return true;
    if (video?.streamType !== 'on-demand') return true;
    if (control.action === 'play' && state.playing) return true;
    if (control.action === 'pause' && !state.playing) return true;
    if (control.action === 'seek') {
      const drift = control.position - expectedPosition(state, sharedNow());
      if (Math.abs(drift) <= store.getState().sync.config.skipThreshold) return true;
    }
    if (navigator.userActivation?.isActive) this.hooks.onRequest(control);
    return false;
  }

  #step(fromState: boolean) {
    const video = getPlayerElement();
    const state = this.#leaderState;
    const { player, sync } = store.getState();
    if (!video || !state) return this.#stopSyncing();
    if (video.streamType === 'live') {
      // Live has no standalone mode either
      if (sync.standalone) store.dispatch(setStandalone(false));
      return this.#stopSyncing();
    }
    if (sync.standalone || video.streamType !== 'on-demand') return this.#stopSyncing();
    // Between channels, or still loading: start afresh once the leader's content plays
    if (channelById(player.channelId)?.namespace !== state.content) return this.#stopSyncing();
    if (!SYNCABLE.has(player.state)) return this.#stopSyncing();

    const step = this.#sync.step(video, state, sharedNow(), sync.config);
    if (!step) return;
    if (fromState) this.hooks.onSample?.(step);
    const last = this.#lastStatus;
    if (
      !last ||
      last.zone !== step.zone ||
      last.rate !== step.rate ||
      Math.abs(last.drift - step.drift) >= 0.05
    ) {
      this.#lastStatus = step;
      store.dispatch(setSyncStatus(step));
    }
  }

  #stopSyncing() {
    this.#sync.release(getPlayerElement());
    if (this.#lastStatus || store.getState().sync.status) {
      this.#lastStatus = null;
      store.dispatch(setSyncStatus(null));
    }
  }
}
