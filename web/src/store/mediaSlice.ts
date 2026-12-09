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

export type DeviceState = 'off' | 'starting' | 'on';

interface MediaSliceState {
  /** Our webcam and mic. */
  cam: DeviceState;
  mic: DeviceState;
  /** Why the last attempt to turn one on failed (permission denied, no device). */
  error: string | null;
  /** Who is speaking now, by user id ('me' for us). */
  speaking: Record<string, boolean>;
  /** Peers whose mic we muted here. */
  muted: Record<string, boolean>;
}

const initialState: MediaSliceState = {
  cam: 'off',
  mic: 'off',
  error: null,
  speaking: {},
  muted: {},
};

const mediaSlice = createSlice({
  name: 'media',
  initialState,
  reducers: {
    setDevice(state, action: PayloadAction<{ kind: 'cam' | 'mic'; state: DeviceState }>) {
      state[action.payload.kind] = action.payload.state;
    },
    setMediaError(state, action: PayloadAction<string | null>) {
      state.error = action.payload;
    },
    setSpeaking(state, action: PayloadAction<{ id: string; speaking: boolean }>) {
      if (action.payload.speaking) state.speaking[action.payload.id] = true;
      else delete state.speaking[action.payload.id];
    },
    setPeerMuted(state, action: PayloadAction<{ id: string; muted: boolean }>) {
      if (action.payload.muted) state.muted[action.payload.id] = true;
      else delete state.muted[action.payload.id];
    },
    /** Leaving a room: devices off, nobody speaking, mutes forgotten. */
    resetMedia() {
      return initialState;
    },
  },
});

export const { setDevice, setMediaError, setSpeaking, setPeerMuted, resetMedia } =
  mediaSlice.actions;
export default mediaSlice.reducer;
