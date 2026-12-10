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
import { loadResearch } from '@/lib/research';

/** The follower's 3-zone rule and the leader's `state` rate (tunable in Research mode). */
export interface SyncConfig {
  /** Stay: |drift| up to this many seconds is left alone. */
  deadzone: number;
  /** Skip: past this many seconds of drift, jump to the leader. */
  skipThreshold: number;
  /** Pace: in between, play this much faster or slower (0.1 = ±10%). */
  pacingRate: number;
  /** How often the leader repeats its `state`, ms. */
  stateIntervalMs: number;
}

export const SYNC_DEFAULTS: SyncConfig = {
  deadzone: 0.2,
  skipThreshold: 1,
  pacingRate: 0.1,
  stateIntervalMs: 250,
};

export type SyncZone = 'stay' | 'pace' | 'skip';

interface SyncSliceState {
  /** Research mode: sync tuning, the sync-delta log and the metrics overlay. */
  research: boolean;
  config: SyncConfig;
  /** A VOD follower playing on their own, ignoring the leader's `state`. */
  standalone: boolean;
  /** The follower's last sync step, or null when not syncing. */
  status: {
    zone: SyncZone;
    /** Our position minus the leader's, s: positive when ahead. */
    drift: number;
    /** The playback rate the step set. */
    rate: number;
  } | null;
}

const initialState: SyncSliceState = {
  research: loadResearch(),
  config: SYNC_DEFAULTS,
  standalone: false,
  status: null,
};

const syncSlice = createSlice({
  name: 'sync',
  initialState,
  reducers: {
    setResearch(state, action: PayloadAction<boolean>) {
      state.research = action.payload;
    },
    setSyncConfig(state, action: PayloadAction<Partial<SyncConfig>>) {
      Object.assign(state.config, action.payload);
    },
    setStandalone(state, action: PayloadAction<boolean>) {
      state.standalone = action.payload;
    },
    setSyncStatus(state, action: PayloadAction<SyncSliceState['status']>) {
      state.status = action.payload;
    },
  },
});

export const { setResearch, setSyncConfig, setStandalone, setSyncStatus } = syncSlice.actions;
export default syncSlice.reducer;
