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
import type { Role } from '@/lib/party/messages';
import { useAppSelector } from '@/store';

/** Our role in the room we've joined, or null outside a room (the lobby, Watch alone). */
export function useRoomRole(): Role | null {
  return useAppSelector(s =>
    s.room.current?.phase === 'joined' ? (s.room.current.me?.role ?? null) : null,
  );
}
