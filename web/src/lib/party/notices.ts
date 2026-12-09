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
import { toast } from 'sonner';
import type { ControlAction } from '@/lib/party/control';

/** How long the leader has to answer a request, ms. */
const REQUEST_TOAST_MS = 15_000;

/** Media time as m:ss, or h:mm:ss past an hour. */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const describe = (control: ControlAction) =>
  control.action === 'seek' ? `jump to ${formatTime(control.position)}` : control.action;

/** The leader's prompt for a follower's request; a newer one from the same follower replaces it. */
export function requestReceived(
  fromId: string,
  fromName: string,
  control: ControlAction,
  onAccept: () => void,
) {
  toast(`${fromName} wants to ${describe(control)}`, {
    id: `request-${fromId}`,
    duration: REQUEST_TOAST_MS,
    action: { label: 'Accept', onClick: onAccept },
    cancel: { label: 'Decline', onClick: () => {} },
  });
}

export function requestSent(leaderName: string, control: ControlAction) {
  toast(`Asked ${leaderName} to ${describe(control)}`, { id: 'request-sent' });
}

export function handedOver(toName: string) {
  toast(`${toName} leads now`);
}

export function becameLeader(fromName: string) {
  toast(`${fromName} made you the leader`);
}
