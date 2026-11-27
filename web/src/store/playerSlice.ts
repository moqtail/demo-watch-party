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
import type { PlayerState, StreamType } from 'moqtail/player';
import { channelById, DEFAULT_CHANNEL_ID } from '@/lib/channels';
import { getQueryParam } from '@/lib/utils';

/** Live target latency bounds and default, in seconds (`liveBuffer({ targetLatency })`). */
export const TARGET_LATENCY = { min: 0.2, max: 10, step: 0.1, default: 1 } as const;

interface PlayerSliceState {
  /** The relay chosen on the Entry page; null until then. */
  connection: { url: string } | null;
  channelId: string;
  targetLatency: number;
  /** What the status pill shows, mirrored from the current player. */
  state: PlayerState;
  streamType: StreamType;
  /** e.g. "1280x720 · 2.0 Mbps", when known. */
  rendition: string | null;
  /** A player error, or a connection lost after the player's own reconnect attempts. */
  connectionLost: boolean;
}

const initialState: PlayerSliceState = {
  connection: null,
  channelId: channelById(getQueryParam('channel'))?.id ?? DEFAULT_CHANNEL_ID,
  targetLatency: TARGET_LATENCY.default,
  state: 'idle',
  streamType: 'unknown',
  rendition: null,
  connectionLost: false,
};

const playerSlice = createSlice({
  name: 'player',
  initialState,
  reducers: {
    setConnection(state, action: PayloadAction<{ url: string } | null>) {
      state.connection = action.payload;
    },
    setChannel(state, action: PayloadAction<string>) {
      if (channelById(action.payload)) state.channelId = action.payload;
    },
    setTargetLatency(state, action: PayloadAction<number>) {
      state.targetLatency = action.payload;
    },
    setPlayerStatus(
      state,
      action: PayloadAction<Partial<Pick<PlayerSliceState, 'state' | 'streamType' | 'rendition'>>>,
    ) {
      Object.assign(state, action.payload);
    },
    setConnectionLost(state, action: PayloadAction<boolean>) {
      state.connectionLost = action.payload;
    },
    /** Back to a fresh start: no relay, no status, no error. The channel and settings stay. */
    resetConnection(state) {
      state.connection = null;
      state.state = 'idle';
      state.streamType = 'unknown';
      state.rendition = null;
      state.connectionLost = false;
    },
  },
});

export const {
  setConnection,
  setChannel,
  setTargetLatency,
  setPlayerStatus,
  setConnectionLost,
  resetConnection,
} = playerSlice.actions;
export default playerSlice.reducer;
