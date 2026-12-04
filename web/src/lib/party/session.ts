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
import { MOQtailClient } from 'moqtail/client';
import { RequestError, Tuple, type MoqtObject, type Publish } from 'moqtail/model';
import { CHANNELS, channelById } from '@/lib/channels';
import { getPlayerElement } from '@/lib/player-element';
import { startClock, sharedNow } from '@/lib/party/clock';
import {
  isRoomName,
  isUserId,
  newUserId,
  NS_ROOT,
  PARTY_TRACK,
  userNamespace,
} from '@/lib/party/ids';
import { decode, encode, type MetaMsg, type Role, type StateMsg } from '@/lib/party/messages';
import {
  drainDatagrams,
  namespaceFields,
  openDataTrack,
  readPushedTrack,
  trackName,
  type DataTrack,
} from '@/lib/party/net';
import { store } from '@/store';
import { setChannel, setConnectionLost } from '@/store/playerSlice';
import {
  enteredRoom,
  leftRoom,
  removePeer,
  setLeaderContent,
  setLobbyRooms,
  setLobbyStatus,
  setMe,
  setRoomPhase,
  upsertPeer,
  type Member,
} from '@/store/roomSlice';

/** How long the join card listens to a room's `meta` before offering a role. */
export const PROBE_MS = 2500;
const META_MS = 2000;
const STATE_MS = 250;
/** A member without `meta` for this long has gone (DOGtail's fallback). */
const STALE_MS = 5000;
/** How long a room may go without a leader before the earliest member takes over. */
const LEADER_GRACE_MS = 3000;
const TICK_MS = 500;
/** Leaving a room page waits this long, so StrictMode's unmount and remount don't leave and rejoin. */
const RELEASE_MS = 150;

const ROOT_FIELDS = NS_ROOT.split('/').length;

/** A member's live `party` track, in any room: the relay pushes one per joined member. */
interface LiveTrack {
  room: string;
  userId: string;
  stop: () => void;
}

/** A member of the room we're in, read from their LiveTrack. */
interface Peer {
  requestId: bigint;
  meta: MetaMsg | null;
  /** Date.now() of the last `meta`. */
  lastSeen: number;
  /** Whether the store lists them (they have a recent `meta`). */
  shown: boolean;
  lastStateSeq: number;
}

interface Me {
  id: string;
  ns: string;
  name: string;
  role: Role;
  joinedAt: number;
  track: DataTrack;
}

/** One visit to a room: from the join card to leaving. */
interface RoomRun {
  room: string;
  closed: boolean;
  peers: Map<string, Peer>;
  me: Me | null;
  timers: ReturnType<typeof setInterval>[];
  stateTimer: ReturnType<typeof setInterval> | null;
  stateSeq: number;
  noLeaderSince: number | null;
}

/** Earliest `joinedAt` first, ties broken by the smaller user id: the same order on every client. */
const byJoinOrder = (a: Member, b: Member) =>
  a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The room client: the tab's second MOQT session (the player has its own, finding #3). It lives
 * outside React, across the lobby and the room, and mirrors what the UI needs into the store.
 *
 * - One SUBSCRIBE_TRACKS on `moqtail/watch-party` for the whole session: the relay pushes every
 *   joined member's `party` track, in every room, and PUBLISH_DONE when it ends.
 * - Lobby: counts those tracks per room. Not namespaces: the relay keeps listing the namespaces
 *   of sessions that ended, but drops their tracks (finding #13).
 * - Room: reads the `party` tracks of its own room; presence comes from them and their `meta`.
 * - Joining publishes `<room>/<userId>` with a `party` track. Each join gets a new user id: the
 *   relay doesn't deliver datagrams when a session republishes a track name it used before.
 */
class PartySession {
  #client: MOQtailClient | null = null;
  #connecting: Promise<MOQtailClient> | null = null;
  #url: string | null = null;
  /** Ending the session on purpose: its `sessionterminated` isn't a lost connection. */
  #closing = false;
  /** Every live `party` track the relay pushed, by PUBLISH request id. */
  #tracks = new Map<bigint, LiveTrack>();
  #roomsDirty = false;
  #run: RoomRun | null = null;
  #releaseTimer: ReturnType<typeof setTimeout> | null = null;
  #channelId = store.getState().player.channelId;
  #unknownContent = new Set<string>();

  constructor() {
    // The leader announces a channel change right away rather than on the next tick
    store.subscribe(() => {
      const channelId = store.getState().player.channelId;
      if (channelId === this.#channelId) return;
      this.#channelId = channelId;
      const run = this.#run;
      if (run?.me?.role === 'leader') this.#sendState(run);
    });
    window.addEventListener('pagehide', event => {
      if (event.persisted || !this.#client) return;
      this.#closing = true;
      void this.#client.disconnect();
    });
  }

  /** Connects to `url` once; later calls with the same URL share the session. */
  async connect(url: string): Promise<MOQtailClient> {
    if (this.#url === url) {
      if (this.#client) return this.#client;
      if (this.#connecting) return this.#connecting;
    } else if (this.#client || this.#connecting) {
      await this.disconnect();
    }
    this.#url = url;
    startClock();
    store.dispatch(setLobbyStatus('connecting'));

    const attempt = (async () => {
      const client = new MOQtailClient({ url, enableDatagrams: true });
      // Listeners go on before init()
      client.on('sessionterminated', reason => this.#onTerminated(client, reason));
      client.on('peerpublish', (msg, stream) => this.#onPeerPublish(client, msg, stream));
      client.on('peerpublishdone', (_msg, requestId) => this.#onPeerPublishDone(requestId));
      client.on('peerpublishskipped', prefix =>
        console.warn(
          '[party] relay skipped a PUBLISH (no stream credit) under',
          prefix.toUtf8Path(),
        ),
      );
      await client.init();
      drainDatagrams(client);
      // A throw here disconnects the whole client (finding #5); sessionterminated reports it
      const { response } = await client.subscribeTracks(Tuple.fromUtf8Path(NS_ROOT));
      if (response instanceof RequestError)
        throw new Error(`relay refused the lobby: ${response.reasonPhrase?.phrase}`);
      return client;
    })();
    this.#connecting = attempt;
    try {
      const client = await attempt;
      if (this.#connecting !== attempt) {
        void client.disconnect();
        throw new Error('superseded by another connection');
      }
      this.#client = client;
      store.dispatch(setLobbyStatus('ready'));
      return client;
    } catch (err) {
      if (this.#connecting === attempt) {
        console.error('[party] could not connect', err);
        store.dispatch(setConnectionLost(true));
      }
      throw err;
    } finally {
      if (this.#connecting === attempt) this.#connecting = null;
    }
  }

  /** Leaves any room and ends the session. */
  async disconnect() {
    this.#closing = true;
    try {
      await this.leave();
      const client = this.#client;
      this.#client = null;
      this.#connecting = null;
      this.#url = null;
      this.#forgetTracks();
      store.dispatch(setLobbyStatus('idle'));
      if (client) await client.disconnect().catch(() => {});
    } finally {
      this.#closing = false;
    }
  }

  /**
   * Opens the join card for `room`: reads its members' tracks and listens for PROBE_MS before
   * offering a role. Calling it again for the same room keeps the current visit.
   */
  enter(url: string, room: string) {
    if (this.#releaseTimer) {
      clearTimeout(this.#releaseTimer);
      this.#releaseTimer = null;
    }
    if (this.#run?.room === room && !this.#run.closed) return;
    if (this.#run) void this.leave();

    const run: RoomRun = {
      room,
      closed: false,
      peers: new Map(),
      me: null,
      timers: [],
      stateTimer: null,
      stateSeq: 0,
      noLeaderSince: null,
    };
    this.#run = run;
    store.dispatch(enteredRoom(room));

    // Members already known; the rest arrive as the relay pushes their tracks
    for (const [requestId, track] of this.#tracks)
      if (track.room === room) this.#addPeer(run, track.userId, requestId);

    void (async () => {
      try {
        await this.connect(url);
      } catch {
        return; // reported as a lost connection
      }
      if (run.closed) return;
      run.timers.push(setInterval(() => this.#tick(run), TICK_MS));
      await sleep(PROBE_MS);
      if (!run.closed && !run.me) store.dispatch(setRoomPhase({ phase: 'choosing' }));
    })();
  }

  /** The room page went away: leave shortly, unless it comes straight back (StrictMode). */
  release(room: string) {
    if (this.#run?.room !== room) return;
    if (this.#releaseTimer) clearTimeout(this.#releaseTimer);
    this.#releaseTimer = setTimeout(() => {
      this.#releaseTimer = null;
      if (this.#run?.room === room) void this.leave();
    }, RELEASE_MS);
  }

  /** Announces us in the current room with `role` and starts our `meta` (and `state` as leader). */
  async join(role: Role) {
    const run = this.#run;
    const client = this.#client;
    if (!run || run.closed || run.me || !client) return;
    store.dispatch(setRoomPhase({ phase: 'joining', error: null }));
    const id = newUserId();
    const ns = userNamespace(run.room, id);
    let published = false;
    let track: DataTrack | null = null;
    try {
      const res = await client.publishNamespace(Tuple.fromUtf8Path(ns));
      if (res instanceof RequestError)
        throw new Error(`relay refused: ${res.reasonPhrase?.phrase}`);
      published = true;
      track = await openDataTrack(client, ns, PARTY_TRACK);
      if (run.closed) throw new Error('left before joining');
    } catch (err) {
      await track?.close();
      if (published) await client.unpublishNamespace(Tuple.fromUtf8Path(ns)).catch(() => {});
      if (run.closed) return;
      console.error('[party] join failed', err);
      store.dispatch(
        setRoomPhase({ phase: 'choosing', error: `Couldn't join: ${(err as Error).message}` }),
      );
      return;
    }

    const name = store.getState().room.name;
    run.me = { id, ns, name, role, joinedAt: sharedNow(), track };
    // A follower starts on the leader's channel
    if (role === 'follower') this.#follow(store.getState().room.current?.leaderContent ?? null);
    this.#sendMeta(run);
    run.timers.push(setInterval(() => this.#sendMeta(run), META_MS));
    if (role === 'leader') this.#startState(run);
    store.dispatch(setMe(this.#member(run.me)));
    store.dispatch(setRoomPhase({ phase: 'joined' }));
  }

  /** Leaves the current room: our track and namespace end. */
  async leave() {
    const run = this.#run;
    if (!run) return;
    this.#run = null;
    run.closed = true;
    for (const timer of run.timers) clearInterval(timer);
    if (run.stateTimer) clearInterval(run.stateTimer);
    run.peers.clear();
    store.dispatch(leftRoom());

    const client = this.#client;
    if (!client || !run.me) return;
    await run.me.track.close();
    await client.unpublishNamespace(Tuple.fromUtf8Path(run.me.ns)).catch(() => {});
  }

  // ---- Members' tracks (lobby and room) ----

  #onPeerPublish(client: MOQtailClient, msg: Publish, stream: ReadableStream<MoqtObject>) {
    const fields = namespaceFields(msg);
    const [room = '', userId = ''] = fields.slice(ROOT_FIELDS);
    if (
      fields.length !== ROOT_FIELDS + 2 ||
      fields.slice(0, ROOT_FIELDS).join('/') !== NS_ROOT ||
      !isRoomName(room) ||
      !isUserId(userId) ||
      trackName(msg) !== PARTY_TRACK // webcam and mic tracks come in Phase 4
    ) {
      void stream.cancel().catch(() => {});
      return;
    }
    const requestId = msg.requestId;
    const stop = readPushedTrack(client, msg, stream, payload => {
      const run = this.#run;
      if (run?.room === room && run.peers.get(userId)?.requestId === requestId)
        this.#onPayload(run, userId, payload);
    });
    this.#tracks.get(requestId)?.stop();
    this.#tracks.set(requestId, { room, userId, stop });
    this.#roomsChanged();
    const run = this.#run;
    if (run?.room === room && !run.closed) this.#addPeer(run, userId, requestId);
  }

  #onPeerPublishDone(requestId: bigint) {
    const track = this.#tracks.get(requestId);
    if (!track) return;
    track.stop();
    this.#tracks.delete(requestId);
    this.#roomsChanged();
    const run = this.#run;
    if (run?.room === track.room && run.peers.get(track.userId)?.requestId === requestId)
      this.#dropPeer(run, track.userId);
  }

  #forgetTracks() {
    for (const track of this.#tracks.values()) track.stop();
    this.#tracks.clear();
    this.#publishRooms();
  }

  // ---- Lobby ----

  /** The relay pushes every track at once on subscribe: one store update for the batch. */
  #roomsChanged() {
    if (this.#roomsDirty) return;
    this.#roomsDirty = true;
    setTimeout(() => this.#publishRooms(), 50);
  }

  #publishRooms() {
    this.#roomsDirty = false;
    const members = new Map<string, Set<string>>();
    for (const { room, userId } of this.#tracks.values()) {
      let users = members.get(room);
      if (!users) members.set(room, (users = new Set()));
      users.add(userId);
    }
    const rooms: Record<string, number> = {};
    for (const [room, users] of members) rooms[room] = users.size;
    store.dispatch(setLobbyRooms(rooms));
  }

  // ---- Room: peers ----

  #addPeer(run: RoomRun, userId: string, requestId: bigint) {
    if (userId === run.me?.id) return; // the relay doesn't push our own tracks, but just in case
    const previous = run.peers.get(userId);
    run.peers.set(userId, {
      requestId,
      meta: previous?.meta ?? null,
      lastSeen: previous?.lastSeen ?? 0,
      shown: previous?.shown ?? false,
      lastStateSeq: -1,
    });
  }

  #dropPeer(run: RoomRun, userId: string) {
    const peer = run.peers.get(userId);
    if (!peer) return;
    run.peers.delete(userId);
    if (peer.shown) store.dispatch(removePeer(userId));
    this.#elect(run);
  }

  #onPayload(run: RoomRun, userId: string, payload: Uint8Array) {
    if (run.closed) return;
    const peer = run.peers.get(userId);
    const msg = decode(payload);
    if (!peer || !msg) return;
    if (msg.t === 'meta') {
      const before = peer.meta;
      peer.meta = msg;
      peer.lastSeen = Date.now();
      const changed =
        !before ||
        before.name !== msg.name ||
        before.role !== msg.role ||
        before.joinedAt !== msg.joinedAt;
      if (changed || !peer.shown) {
        peer.shown = true;
        store.dispatch(
          upsertPeer({ id: userId, name: msg.name, role: msg.role, joinedAt: msg.joinedAt }),
        );
        this.#elect(run);
      }
    } else if (msg.t === 'state') {
      if (userId !== this.#leaderPeer(run) || msg.seq <= peer.lastStateSeq) return;
      peer.lastStateSeq = msg.seq;
      this.#onLeaderState(msg);
    }
    // request, handover and chat come in Phases 3 and 4
  }

  /** The peer whose `state` counts: the first leader in join order, or none. */
  #leaderPeer(run: RoomRun): string | undefined {
    if (run.me?.role === 'leader') return undefined;
    let best: Member | undefined;
    for (const [id, peer] of run.peers) {
      if (!peer.shown || peer.meta?.role !== 'leader') continue;
      const m = { id, name: peer.meta.name, role: peer.meta.role, joinedAt: peer.meta.joinedAt };
      if (!best || byJoinOrder(m, best) < 0) best = m;
    }
    return best?.id;
  }

  #onLeaderState(msg: StateMsg) {
    const current = store.getState().room.current;
    if (current && current.leaderContent !== msg.content)
      store.dispatch(setLeaderContent(msg.content));
    if (this.#run?.me?.role === 'follower') this.#follow(msg.content);
  }

  /** Followers play what the leader plays (Phase 2: the channel only). */
  #follow(content: string | null) {
    if (!content) return;
    const channel = CHANNELS.find(c => c.namespace === content);
    if (!channel) {
      if (!this.#unknownContent.has(content)) {
        this.#unknownContent.add(content);
        console.warn('[party] the leader plays a channel this page does not know:', content);
      }
      return;
    }
    if (store.getState().player.channelId !== channel.id) store.dispatch(setChannel(channel.id));
  }

  // ---- Room: us ----

  #member(me: Me): Member {
    return { id: me.id, name: me.name, role: me.role, joinedAt: me.joinedAt };
  }

  #sendMeta(run: RoomRun) {
    const me = run.me;
    if (!me || run.closed) return;
    me.track.send(
      encode({
        t: 'meta',
        name: me.name,
        role: me.role,
        joinedAt: me.joinedAt,
        standalone: false,
        cam: false,
        mic: false,
      }),
    );
  }

  #startState(run: RoomRun) {
    if (run.stateTimer) return;
    this.#sendState(run);
    run.stateTimer = setInterval(() => this.#sendState(run), STATE_MS);
  }

  #sendState(run: RoomRun) {
    const me = run.me;
    const channel = channelById(store.getState().player.channelId);
    if (!me || run.closed || me.role !== 'leader' || !channel) return;
    const video = getPlayerElement();
    const position = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    me.track.send(
      encode({
        t: 'state',
        seq: ++run.stateSeq,
        content: channel.namespace,
        playing: video ? !video.paused : false,
        position,
        at: sharedNow(),
        rate: video?.playbackRate || 1,
      }),
    );
  }

  #setRole(run: RoomRun, role: Role) {
    const me = run.me;
    if (!me || me.role === role) return;
    console.info(`[party] now ${role}`);
    me.role = role;
    if (role === 'leader') {
      this.#startState(run);
    } else {
      if (run.stateTimer) clearInterval(run.stateTimer);
      run.stateTimer = null;
      this.#follow(store.getState().room.current?.leaderContent ?? null);
    }
    this.#sendMeta(run);
    store.dispatch(setMe(this.#member(me)));
  }

  /**
   * Every client runs the same rule, so they agree without talking:
   * - two or more leaders: the first in join order keeps it, the others step down;
   * - no leader for LEADER_GRACE_MS: the first member in join order takes over.
   */
  #elect(run: RoomRun) {
    const me = run.me;
    if (!me || run.closed) return;
    const members: Member[] = [this.#member(me)];
    for (const [id, peer] of run.peers) {
      if (peer.shown && peer.meta)
        members.push({
          id,
          name: peer.meta.name,
          role: peer.meta.role,
          joinedAt: peer.meta.joinedAt,
        });
    }
    members.sort(byJoinOrder);
    const leaders = members.filter(m => m.role === 'leader');
    if (leaders.length) {
      run.noLeaderSince = null;
      if (me.role === 'leader' && leaders[0]!.id !== me.id) this.#setRole(run, 'follower');
      return;
    }
    const now = Date.now();
    run.noLeaderSince ??= now;
    if (now - run.noLeaderSince >= LEADER_GRACE_MS && members[0]!.id === me.id) {
      run.noLeaderSince = null;
      this.#setRole(run, 'leader');
    }
  }

  #tick(run: RoomRun) {
    if (run.closed) return;
    const now = Date.now();
    for (const [userId, peer] of run.peers) {
      if (peer.shown && now - peer.lastSeen > STALE_MS) {
        peer.shown = false;
        store.dispatch(removePeer(userId));
      }
    }
    this.#elect(run);
  }

  #onTerminated(client: MOQtailClient, reason: unknown) {
    // Ours: the current client, or the one still connecting (not yet assigned)
    const ours = client === this.#client || (!this.#client && this.#connecting !== null);
    if (this.#closing || !ours) return;
    console.error('[party] session ended', reason);
    this.#client = null;
    this.#connecting = null;
    this.#url = null;
    this.#forgetTracks();
    const run = this.#run;
    if (run) {
      this.#run = null;
      run.closed = true;
      for (const timer of run.timers) clearInterval(timer);
      if (run.stateTimer) clearInterval(run.stateTimer);
    }
    store.dispatch(setConnectionLost(true));
  }
}

export const party = new PartySession();
