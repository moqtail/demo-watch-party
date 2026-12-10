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
import { isRequestError, Tuple, type MoqtObject, type Publish } from 'moqtail/model';
import { CHANNELS } from '@/lib/channels';
import { roomMedia } from '@/lib/media/room-media';
import { syncLog } from '@/lib/research';
import { startClock, sharedNow } from '@/lib/party/clock';
import {
  isRoomName,
  isUserId,
  newUserId,
  NS_ROOT,
  PARTY_TRACK,
  userNamespace,
} from '@/lib/party/ids';
import type { ControlAction } from '@/lib/party/control';
import {
  decode,
  encode,
  type HandoverMsg,
  type MetaMsg,
  type PartyMsg,
  type RequestMsg,
  type Role,
  type StateMsg,
} from '@/lib/party/messages';
import {
  drainDatagrams,
  namespaceFields,
  openDataTrack,
  readPushedTrack,
  trackName,
  type DataTrack,
} from '@/lib/party/net';
import { becameLeader, handedOver, requestReceived, requestSent } from '@/lib/party/notices';
import { RoomPlayback } from '@/lib/party/playback';
import { store } from '@/store';
import { setChannel, setConnectionLost } from '@/store/playerSlice';
import {
  addChat,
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
/** A member without `meta` for this long has gone (DOGtail's fallback). */
const STALE_MS = 5000;
/** How long a room may go without a leader before the earliest member takes over. */
const LEADER_GRACE_MS = 3000;
const TICK_MS = 500;
/** Leaving a room page waits this long, so StrictMode's unmount and remount don't leave and rejoin. */
const RELEASE_MS = 150;
/** One-off messages (request, handover, chat) go out now and again at these delays, ms: datagrams can be lost. */
const RESEND_MS = [120, 300];
/** How long a one-off message's id is remembered, to drop its repeats, ms. */
const SEEN_MS = 10_000;
/** A follower asks again for the same thing no sooner than this, ms. */
const REQUEST_COOLDOWN_MS = 2000;
/** The longest chat message, in characters (decode() enforces it on receipt too). */
export const CHAT_MAX = 500;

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
  /** Our leadership term: what we last led with, or the room's when we joined. */
  term: number;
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
  stateTimer: ReturnType<typeof setTimeout> | null;
  stateSeq: number;
  noLeaderSince: number | null;
  /** The highest leadership term seen in the room. */
  term: number;
  /** Ids of one-off messages already handled, with when to forget them. */
  seen: Map<string, number>;
  msgSeq: number;
  lastRequest: { key: string; at: number } | null;
  /** Back after a dropped session: join with whichever role the room has free, without asking. */
  autoJoin: boolean;
}

/** Earliest `joinedAt` first, ties broken by the smaller user id: the same order on every client. */
const byJoinOrder = (a: Member, b: Member) =>
  a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A leader with a later term first, then join order: who keeps leading when several claim it. */
const byLeadership = (a: Member & { term: number }, b: Member & { term: number }) =>
  b.term - a.term || byJoinOrder(a, b);

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Waits before asking for the lobby again, ms; the session stays up while it does. */
const LOBBY_RETRY_MS = [1000, 3000];
/** After the session drops: waits before each try to connect again, ms. Then Connection lost. */
const RECONNECT_MS = [500, 2000, 5000];

/**
 * The tab's MOQT session, which the player shares when it plays from the same relay. It lives
 * outside React, across the lobby and the room, and mirrors what the UI needs into the store.
 *
 * - One SUBSCRIBE_TRACKS on `moqtail/watch-party` for the whole session: the relay pushes every
 *   joined member's `party` track, in every room, and PUBLISH_DONE when it ends.
 * - Lobby: counts those tracks per room. Not namespaces: the relay keeps listing the namespaces
 *   of sessions that ended, but drops their tracks.
 * - Room: reads the `party` tracks of its own room; presence comes from them and their `meta`.
 * - Joining publishes `<room>/<userId>` with a `party` track. Each join gets a new user id: the
 *   relay doesn't deliver datagrams when a session republishes a track name it used before.
 * - Leadership has terms: a handover or a takeover starts a later one, and the latest wins, so a
 *   late message from an old leader can't take it back.
 * - A dropped session reconnects a few times; a room we were in is joined again on its own.
 */
class PartySession {
  #client: MOQtailClient | null = null;
  #connecting: Promise<MOQtailClient> | null = null;
  #url: string | null = null;
  /** Ending the session on purpose: its `sessionterminated` isn't a lost connection. */
  #closing = false;
  /** Connecting again after the session dropped; Connection lost only shows if that fails. */
  #reconnecting = false;
  /** Every live `party` track the relay pushed, by PUBLISH request id. */
  #tracks = new Map<bigint, LiveTrack>();
  #roomsDirty = false;
  #run: RoomRun | null = null;
  #releaseTimer: ReturnType<typeof setTimeout> | null = null;
  #channelId = store.getState().player.channelId;
  #standalone = store.getState().sync.standalone;
  #devices = this.#deviceFlags();
  #unknownContent = new Set<string>();
  #playback = new RoomPlayback({
    onLocalChange: () => {
      const run = this.#run;
      if (run?.me?.role === 'leader') this.#sendState(run);
    },
    onRequest: control => this.#sendRequest(control),
    onSample: step => {
      if (store.getState().sync.research) syncLog.add(step);
    },
  });

  constructor() {
    store.subscribe(() => {
      const { player, sync } = store.getState();
      const run = this.#run;
      // The leader announces a channel change right away rather than on the next tick
      if (player.channelId !== this.#channelId) {
        this.#channelId = player.channelId;
        if (run?.me?.role === 'leader') this.#sendState(run);
      }
      const devices = this.#deviceFlags();
      if (devices.cam !== this.#devices.cam || devices.mic !== this.#devices.mic) {
        this.#devices = devices;
        if (run?.me) {
          this.#sendMeta(run);
          store.dispatch(setMe(this.#member(run.me)));
        }
      }
      if (sync.standalone !== this.#standalone) {
        this.#standalone = sync.standalone;
        if (run?.me) {
          this.#sendMeta(run);
          store.dispatch(setMe(this.#member(run.me)));
        }
        if (!sync.standalone) this.#playback.resync();
      }
    });
    window.addEventListener('pagehide', event => {
      if (event.persisted || !this.#client) return;
      this.#closing = true;
      void this.#client.disconnect();
    });
  }

  /** Whether the session dropped and is connecting again. */
  get reconnecting(): boolean {
    return this.#reconnecting;
  }

  /** The connected session to `url`, for the player to share; null while there's none. */
  clientFor(url: string): MOQtailClient | null {
    return this.#url === url ? this.#client : null;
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
      try {
        await this.#subscribeLobby(client);
      } catch (err) {
        // No lobby, no rooms: end the session, which is still up
        void client.disconnect().catch(() => {});
        throw err;
      }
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
        if (!this.#reconnecting) store.dispatch(setConnectionLost(true));
      }
      throw err;
    } finally {
      if (this.#connecting === attempt) this.#connecting = null;
    }
  }

  /**
   * The lobby's SUBSCRIBE_TRACKS. A refusal, or a request stream the relay closes without
   * answering (`RequestClosedError`), fails only this request: it's asked again a few times.
   */
  async #subscribeLobby(client: MOQtailClient) {
    for (let attempt = 0; ; attempt++) {
      let error: unknown;
      try {
        const { response } = await client.subscribeTracks(Tuple.fromUtf8Path(NS_ROOT));
        if (!isRequestError(response)) return;
        error = new Error(`relay refused the lobby: ${response.reasonPhrase}`);
      } catch (err) {
        error = err;
      }
      const retry = LOBBY_RETRY_MS[attempt];
      if (retry === undefined) throw error;
      console.warn('[party] lobby subscription failed, asking again', error);
      await sleep(retry);
    }
  }

  /** Leaves any room and ends the session. */
  async disconnect() {
    this.#closing = true;
    this.#reconnecting = false;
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
   * offering a role, or with `autoJoin`, taking the free one. Calling it again for the same room
   * keeps the current visit.
   */
  enter(url: string, room: string, autoJoin = false) {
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
      term: 0,
      seen: new Map(),
      msgSeq: 0,
      lastRequest: null,
      autoJoin,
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
      if (run.closed || run.me) return;
      if (run.autoJoin) void this.join(this.#freeRole(run));
      else store.dispatch(setRoomPhase({ phase: 'choosing' }));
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
      if (isRequestError(res)) throw new Error(`relay refused: ${res.reasonPhrase}`);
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
    // A new leader starts a term; a follower takes the room's
    if (role === 'leader') run.term++;
    run.me = { id, ns, name, role, term: run.term, joinedAt: sharedNow(), track };
    this.#playback.setMode(role);
    roomMedia.start(client, run.room, id);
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
    if (run.stateTimer) clearTimeout(run.stateTimer);
    run.peers.clear();
    this.#playback.setMode('off');
    store.dispatch(leftRoom());

    const client = this.#client;
    if (!client || !run.me) return;
    await roomMedia.stop();
    await run.me.track.close();
    await client.unpublishNamespace(Tuple.fromUtf8Path(run.me.ns)).catch(() => {});
  }

  /** As leader: makes `userId` the leader, and us a follower. */
  handOver(userId: string) {
    const run = this.#run;
    const me = run?.me;
    const peer = run?.peers.get(userId);
    if (!run || !me || me.role !== 'leader' || !peer?.shown || !peer.meta) return;
    const term = Math.max(run.term, me.term) + 1;
    this.#sendOnce(run, { t: 'handover', id: this.#messageId(run), to: userId, term });
    run.term = term;
    this.#setRole(run, 'follower');
    handedOver(peer.meta.name);
  }

  /** Sends a chat message to the room, and shows it in ours. */
  sendChat(text: string) {
    const run = this.#run;
    const me = run?.me;
    const clean = text.trim().slice(0, CHAT_MAX);
    if (!run || !me || !clean) return;
    const msg = { t: 'chat', id: this.#messageId(run), text: clean, at: sharedNow() } as const;
    run.seen.set(msg.id, Date.now() + SEEN_MS);
    this.#sendOnce(run, msg);
    store.dispatch(addChat({ id: msg.id, from: me.id, name: me.name, text: clean, at: msg.at }));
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
    roomMedia.forgetPeer(userId);
    this.#elect(run);
  }

  #onPayload(run: RoomRun, userId: string, payload: Uint8Array) {
    if (run.closed) return;
    const peer = run.peers.get(userId);
    const msg = decode(payload);
    if (!peer || !msg) return;
    switch (msg.t) {
      case 'meta': {
        const before = peer.meta;
        peer.meta = msg;
        peer.lastSeen = Date.now();
        run.term = Math.max(run.term, msg.term);
        const changed =
          !before ||
          before.name !== msg.name ||
          before.role !== msg.role ||
          before.term !== msg.term ||
          before.standalone !== msg.standalone ||
          before.cam !== msg.cam ||
          before.mic !== msg.mic ||
          before.joinedAt !== msg.joinedAt;
        if (changed || !peer.shown) {
          peer.shown = true;
          store.dispatch(
            upsertPeer({
              id: userId,
              name: msg.name,
              role: msg.role,
              joinedAt: msg.joinedAt,
              standalone: msg.standalone,
              cam: msg.cam,
              mic: msg.mic,
            }),
          );
          roomMedia.updatePeer(userId, { cam: msg.cam, mic: msg.mic });
          this.#elect(run);
        }
        return;
      }
      case 'state':
        if (userId !== this.#leaderPeer(run) || msg.seq <= peer.lastStateSeq) return;
        peer.lastStateSeq = msg.seq;
        run.term = Math.max(run.term, msg.term);
        this.#onLeaderState(msg);
        return;
      case 'request':
        if (this.#firstTime(run, msg.id)) this.#onRequest(run, userId, msg);
        return;
      case 'handover':
        if (this.#firstTime(run, msg.id)) this.#onHandover(run, userId, msg);
        return;
      case 'chat': {
        const name = peer.meta?.name;
        if (name && this.#firstTime(run, msg.id))
          store.dispatch(addChat({ id: msg.id, from: userId, name, text: msg.text, at: msg.at }));
        return;
      }
    }
  }

  /** Whether a one-off message's id is new; repeats of it are dropped. */
  #firstTime(run: RoomRun, id: string): boolean {
    if (run.seen.has(id)) return false;
    run.seen.set(id, Date.now() + SEEN_MS);
    return true;
  }

  /** As leader: a follower asks to play, pause or seek. Accepting applies it for everyone. */
  #onRequest(run: RoomRun, userId: string, msg: RequestMsg) {
    const me = run.me;
    const name = run.peers.get(userId)?.meta?.name;
    if (!me || me.role !== 'leader' || msg.to !== me.id || !name) return;
    const control: ControlAction =
      msg.action === 'seek'
        ? { action: 'seek', position: msg.position ?? 0 }
        : { action: msg.action };
    requestReceived(userId, name, control, () => {
      if (this.#run === run && run.me?.role === 'leader') this.#playback.apply(control);
    });
  }

  /**
   * The leader hands over to us. The sender has stepped down by the time this arrives, so what
   * counts is that it held the latest term.
   */
  #onHandover(run: RoomRun, userId: string, msg: HandoverMsg) {
    const me = run.me;
    const from = run.peers.get(userId)?.meta;
    if (!me || msg.to !== me.id || !from || from.term < run.term || msg.term <= run.term) return;
    run.term = msg.term;
    me.term = msg.term;
    this.#setRole(run, 'leader');
    becameLeader(from.name);
  }

  /** As a synced follower: asks the leader to do what we pressed. */
  #sendRequest(control: ControlAction) {
    const run = this.#run;
    const me = run?.me;
    const leaderId = run && this.#leaderPeer(run);
    const leader = leaderId && run.peers.get(leaderId)?.meta;
    if (!run || !me || me.role !== 'follower' || !leaderId || !leader) return;
    const key = control.action === 'seek' ? `seek:${Math.round(control.position)}` : control.action;
    const now = Date.now();
    if (run.lastRequest?.key === key && now - run.lastRequest.at < REQUEST_COOLDOWN_MS) return;
    run.lastRequest = { key, at: now };
    this.#sendOnce(run, {
      t: 'request',
      id: this.#messageId(run),
      to: leaderId,
      action: control.action,
      ...(control.action === 'seek' && { position: control.position }),
    });
    requestSent(leader.name, control);
  }

  #messageId(run: RoomRun): string {
    return `${run.me?.id ?? 'x'}-${++run.msgSeq}`;
  }

  /** Sends a one-off message a few times; receivers drop the repeats by its id. */
  #sendOnce(run: RoomRun, msg: PartyMsg) {
    const payload = encode(msg);
    const track = run.me?.track;
    if (!track) return;
    // The first copy goes before anything sent after this call (a handover before our new `meta`)
    track.send(payload);
    for (const delay of RESEND_MS) {
      setTimeout(() => {
        if (!run.closed) track.send(payload);
      }, delay);
    }
  }

  /** The peer whose `state` counts: the leader with the latest term, then the earliest. */
  #leaderPeer(run: RoomRun): string | undefined {
    if (run.me?.role === 'leader') return undefined;
    let best: (Member & { term: number }) | undefined;
    for (const [id, peer] of run.peers) {
      if (!peer.shown || peer.meta?.role !== 'leader') continue;
      const m = this.#peerMember(id, peer.meta);
      if (!best || byLeadership(m, best) < 0) best = m;
    }
    return best?.id;
  }

  #onLeaderState(msg: StateMsg) {
    const current = store.getState().room.current;
    if (current && current.leaderContent !== msg.content)
      store.dispatch(setLeaderContent(msg.content));
    if (this.#run?.me?.role !== 'follower') return;
    this.#follow(msg.content);
    this.#playback.onLeaderState(msg);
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
    return {
      id: me.id,
      name: me.name,
      role: me.role,
      joinedAt: me.joinedAt,
      standalone: store.getState().sync.standalone,
      ...this.#deviceFlags(),
    };
  }

  /** Whether our webcam and mic are on, as `meta` says. */
  #deviceFlags() {
    const { cam, mic } = store.getState().media;
    return { cam: cam === 'on', mic: mic === 'on' };
  }

  #peerMember(id: string, meta: MetaMsg): Member & { term: number } {
    return {
      id,
      name: meta.name,
      role: meta.role,
      joinedAt: meta.joinedAt,
      standalone: meta.standalone,
      cam: meta.cam,
      mic: meta.mic,
      term: meta.term,
    };
  }

  #sendMeta(run: RoomRun) {
    const me = run.me;
    if (!me || run.closed) return;
    me.track.send(
      encode({
        t: 'meta',
        name: me.name,
        role: me.role,
        term: me.term,
        joinedAt: me.joinedAt,
        standalone: store.getState().sync.standalone,
        ...this.#deviceFlags(),
      }),
    );
  }

  /** As leader: `state` now and then every `stateIntervalMs` (read each time: it's tunable). */
  #startState(run: RoomRun) {
    if (run.stateTimer) return;
    const loop = () => {
      this.#sendState(run);
      run.stateTimer = setTimeout(loop, store.getState().sync.config.stateIntervalMs);
    };
    loop();
  }

  #stopState(run: RoomRun) {
    if (run.stateTimer) clearTimeout(run.stateTimer);
    run.stateTimer = null;
  }

  #sendState(run: RoomRun) {
    const me = run.me;
    const playback = this.#playback.snapshot();
    if (!me || run.closed || me.role !== 'leader' || !playback) return;
    me.track.send(
      encode({ t: 'state', seq: ++run.stateSeq, term: me.term, at: sharedNow(), ...playback }),
    );
  }

  #setRole(run: RoomRun, role: Role) {
    const me = run.me;
    if (!me || me.role === role) return;
    console.info(`[party] now ${role} (term ${me.term})`);
    me.role = role;
    this.#playback.setMode(role);
    if (role === 'leader') {
      this.#startState(run);
    } else {
      this.#stopState(run);
      this.#follow(store.getState().room.current?.leaderContent ?? null);
    }
    this.#sendMeta(run);
    store.dispatch(setMe(this.#member(me)));
  }

  /**
   * Every client runs the same rule, so they agree without talking:
   * - two or more leaders: the latest term keeps it (then the first in join order), the others
   *   step down;
   * - no leader for LEADER_GRACE_MS: the first member in join order takes over, in a new term.
   */
  #elect(run: RoomRun) {
    const me = run.me;
    if (!me || run.closed) return;
    const members = [{ ...this.#member(me), term: me.term }];
    for (const [id, peer] of run.peers) {
      if (peer.shown && peer.meta) members.push(this.#peerMember(id, peer.meta));
    }
    const leaders = members.filter(m => m.role === 'leader').sort(byLeadership);
    if (leaders.length) {
      run.noLeaderSince = null;
      if (me.role === 'leader' && leaders[0]!.id !== me.id) this.#setRole(run, 'follower');
      return;
    }
    const now = Date.now();
    run.noLeaderSince ??= now;
    if (now - run.noLeaderSince >= LEADER_GRACE_MS && members.sort(byJoinOrder)[0]!.id === me.id) {
      run.noLeaderSince = null;
      me.term = ++run.term;
      this.#setRole(run, 'leader');
    }
  }

  #tick(run: RoomRun) {
    if (run.closed) return;
    const now = Date.now();
    for (const [id, forgetAt] of run.seen) if (forgetAt < now) run.seen.delete(id);
    for (const [userId, peer] of run.peers) {
      if (peer.shown && now - peer.lastSeen > STALE_MS) {
        peer.shown = false;
        peer.meta = null;
        store.dispatch(removePeer(userId));
        roomMedia.forgetPeer(userId);
      }
    }
    this.#elect(run);
  }

  #onTerminated(client: MOQtailClient, reason: unknown) {
    // Ours: the current client, or the one still connecting (not yet assigned)
    const ours = client === this.#client || (!this.#client && this.#connecting !== null);
    if (this.#closing || this.#reconnecting || !ours) return;
    console.error('[party] session ended', reason);
    const url = this.#url;
    const run = this.#run;
    const room = run && !run.closed ? run.room : null;
    this.#client = null;
    this.#connecting = null;
    this.#url = null;
    this.#forgetTracks();
    if (run) {
      this.#run = null;
      run.closed = true;
      for (const timer of run.timers) clearInterval(timer);
      this.#stopState(run);
      this.#playback.setMode('off');
      void roomMedia.stop();
    }
    if (url) void this.#reconnect(url, room);
    else store.dispatch(setConnectionLost(true));
  }

  /**
   * After the session dropped: connects again, and joins `room` again if we were in one (the
   * player, which shared the session, loads again on the new one). Connection lost shows only
   * once every try failed.
   */
  async #reconnect(url: string, room: string | null) {
    this.#reconnecting = true;
    store.dispatch(setLobbyStatus('connecting'));
    if (room) store.dispatch(enteredRoom(room));
    for (const [i, wait] of RECONNECT_MS.entries()) {
      await sleep(wait);
      if (!this.#reconnecting) return; // left meanwhile (Restart, another relay)
      try {
        await this.connect(url);
        break;
      } catch (err) {
        console.warn(`[party] reconnect ${i + 1}/${RECONNECT_MS.length} failed`, err);
        if (i === RECONNECT_MS.length - 1) {
          this.#reconnecting = false;
          store.dispatch(setConnectionLost(true));
          return;
        }
      }
    }
    if (!this.#reconnecting) return;
    this.#reconnecting = false;
    console.info('[party] reconnected');
    // Only if that room's page is still open
    const path = decodeURIComponent(location.hash.replace(/^#/, '').split('?')[0] ?? '');
    if (room && path === `/room/${room}`) this.enter(url, room, true);
  }

  /** The role a room has free: leader when nobody leads, else follower (as the join card offers). */
  #freeRole(run: RoomRun): Role {
    for (const peer of run.peers.values())
      if (peer.shown && peer.meta?.role === 'leader') return 'follower';
    return 'leader';
  }
}

export const party = new PartySession();
