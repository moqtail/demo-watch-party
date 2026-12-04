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
import { cleanName } from '@/lib/party/ids';

/** What the Entry page remembers on this device, as DOGtail's join screen does. */
export interface Profile {
  name: string;
  /** A relay typed under Advanced; empty when the list is used. */
  customRelay: string;
}

const KEY = 'watch-party.profile';

export function loadProfile(): Profile {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Profile>;
    return {
      name: typeof raw.name === 'string' ? cleanName(raw.name) : '',
      customRelay: typeof raw.customRelay === 'string' ? raw.customRelay.trim() : '',
    };
  } catch {
    // Storage blocked or corrupt: start blank
    return { name: '', customRelay: '' };
  }
}

export function saveProfile(profile: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    // Storage blocked: asked again next time
  }
}
