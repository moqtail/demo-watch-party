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

/** Phase 1 tabs. Later: Sync, Research (Phase 5) and Devices (Phase 4). */
export const SETTINGS_TABS = ['Channel', 'Player'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

interface GeneralState {
  settingsOpen: boolean;
  settingsTab: SettingsTab;
}

const initialState: GeneralState = {
  settingsOpen: false,
  settingsTab: 'Channel',
};

const generalSlice = createSlice({
  name: 'general',
  initialState,
  reducers: {
    /** Opens the Settings dialog, on `tab` when given, else on the last one shown. */
    openSettings(state, action: PayloadAction<SettingsTab | undefined>) {
      state.settingsOpen = true;
      if (action.payload) state.settingsTab = action.payload;
    },
    setSettingsOpen(state, action: PayloadAction<boolean>) {
      state.settingsOpen = action.payload;
    },
    setSettingsTab(state, action: PayloadAction<SettingsTab>) {
      state.settingsTab = action.payload;
    },
  },
});

export const { openSettings, setSettingsOpen, setSettingsTab } = generalSlice.actions;
export default generalSlice.reducer;
