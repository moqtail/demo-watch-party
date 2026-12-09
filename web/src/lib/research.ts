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
import type { SyncStep } from '@/lib/party/sync';
import { getQueryParam } from '@/lib/utils';

const STORAGE_KEY = 'watch-party.research';

/** Research mode: `?research=1` (or `0`) sets it and is remembered; else the remembered choice. */
export function loadResearch(): boolean {
  const param = getQueryParam('research');
  if (param === '1' || param === '0') {
    saveResearch(param === '1');
    return param === '1';
  }
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveResearch(on: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
  } catch {
    // Private mode: it lasts for this page only
  }
}

/**
 * The sync-delta log, as the old app kept it: one row per `state` a follower received,
 * `[Date.now(), drift (s), skipped ? 1 : 0]`.
 */
const rows: [number, number, number][] = [];
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

export const syncLog = {
  add(step: SyncStep) {
    rows.push([Date.now(), step.drift, step.zone === 'skip' ? 1 : 0]);
    notify();
  },
  clear() {
    rows.length = 0;
    notify();
  },
  /** For useSyncExternalStore. */
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  size: () => rows.length,
  /** Saves the log as `sync_deltas_<ms>.csv`, rows only, as the old app wrote it. */
  download() {
    const csv = rows.map(row => row.join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `sync_deltas_${Date.now()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
