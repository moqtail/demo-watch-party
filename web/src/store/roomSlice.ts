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
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { Role } from '@/lib/party/messages';
import { loadProfile } from '@/lib/profile';

/** A member as the room panel shows it, from their latest `meta`. */
export interface Member {
  id: string;
  name: string;
  role: Role;
  /** Shared clock, ms. */
  joinedAt: number;
  /** A follower playing on their own (VOD Standalone). */
  standalone: boolean;
  /** Sending their webcam, their mic. */
  cam: boolean;
  mic: boolean;
}

/** A chat message as the panel shows it. */
export interface ChatEntry {
  id: string;
  /** Sender's user id. */
  from: string;
  name: string;
  text: string;
  /** Shared clock, ms. */
  at: number;
}

/** The chat keeps this many messages. */
const CHAT_KEEP = 200;

/**
 * - `probing`: listening to the room's `meta` before offering a role
 * - `choosing`: the join card offers the roles the room allows
 * - `joining`: announcing ourselves
 * - `joined`: in the room
 */
export type RoomPhase = 'probing' | 'choosing' | 'joining' | 'joined';

interface RoomSliceState {
  /** Our display name, from the Entry page. */
  name: string;
  lobby: {
    status: 'idle' | 'connecting' | 'ready';
    /** Room name → how many namespaces the relay lists in it. */
    rooms: Record<string, number>;
  };
  /** The room we're looking at or in, or null in the lobby. */
  current: {
    room: string;
    phase: RoomPhase;
    error: string | null;
    /** Set once joined. */
    me: Member | null;
    /** The leader's `state.content`, when one has arrived. */
    leaderContent: string | null;
  } | null;
  /** Everyone else in the current room with a recent `meta`, by user id. */
  peers: Record<string, Member>;
  /** The current room's chat since we joined, oldest first. */
  chat: ChatEntry[];
}

const initialState: RoomSliceState = {
  name: loadProfile().name,
  lobby: { status: 'idle', rooms: {} },
  current: null,
  peers: {},
  chat: [],
};

const roomSlice = createSlice({
  name: 'room',
  initialState,
  reducers: {
    setName(state, action: PayloadAction<string>) {
      state.name = action.payload;
    },
    setLobbyStatus(state, action: PayloadAction<RoomSliceState['lobby']['status']>) {
      state.lobby.status = action.payload;
    },
    setLobbyRooms(state, action: PayloadAction<Record<string, number>>) {
      state.lobby.rooms = action.payload;
    },
    enteredRoom(state, action: PayloadAction<string>) {
      state.current = {
        room: action.payload,
        phase: 'probing',
        error: null,
        me: null,
        leaderContent: null,
      };
      state.peers = {};
      state.chat = [];
    },
    setRoomPhase(state, action: PayloadAction<{ phase: RoomPhase; error?: string | null }>) {
      if (!state.current) return;
      state.current.phase = action.payload.phase;
      if (action.payload.error !== undefined) state.current.error = action.payload.error;
    },
    setMe(state, action: PayloadAction<Member | null>) {
      if (state.current) state.current.me = action.payload;
    },
    setLeaderContent(state, action: PayloadAction<string | null>) {
      if (state.current) state.current.leaderContent = action.payload;
    },
    upsertPeer(state, action: PayloadAction<Member>) {
      state.peers[action.payload.id] = action.payload;
    },
    removePeer(state, action: PayloadAction<string>) {
      delete state.peers[action.payload];
    },
    addChat(state, action: PayloadAction<ChatEntry>) {
      state.chat.push(action.payload);
      if (state.chat.length > CHAT_KEEP) state.chat.splice(0, state.chat.length - CHAT_KEEP);
    },
    leftRoom(state) {
      state.current = null;
      state.peers = {};
      state.chat = [];
    },
    /** After a lost connection: the lobby and room go, the name stays. */
    resetRoom(state) {
      state.lobby = { status: 'idle', rooms: {} };
      state.current = null;
      state.peers = {};
      state.chat = [];
    },
  },
});

export const {
  setName,
  setLobbyStatus,
  setLobbyRooms,
  enteredRoom,
  setRoomPhase,
  setMe,
  setLeaderContent,
  upsertPeer,
  removePeer,
  addChat,
  leftRoom,
  resetRoom,
} = roomSlice.actions;
export default roomSlice.reducer;
