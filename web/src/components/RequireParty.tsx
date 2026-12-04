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
import { Navigate, useLocation } from 'react-router';
import type { EntryState } from '@/routes/Entry';
import { useAppSelector } from '@/store';

/**
 * The lobby and rooms need a relay and a name. Without them (a fresh tab on an invite link),
 * the Entry page asks, then comes back here.
 */
export default function RequireParty({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const connection = useAppSelector(s => s.player.connection);
  const name = useAppSelector(s => s.room.name);

  if (!connection || !name) {
    const state: EntryState = { next: location.pathname };
    return <Navigate to={{ pathname: '/', search: location.search }} state={state} replace />;
  }
  return children;
}
