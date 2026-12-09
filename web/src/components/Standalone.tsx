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
import { RefreshCw, Unlink } from 'lucide-react';
import { CONTROL_BUTTON } from '@/components/controls';
import { Button } from '@/components/ui/button';
import { useRoomRole } from '@/hooks/use-room-role';
import { useAppDispatch, useAppSelector } from '@/store';
import { setStandalone } from '@/store/syncSlice';

/** A VOD follower switches between following the leader and playing on their own. */
export function StandaloneToggle() {
  const dispatch = useAppDispatch();
  const role = useRoomRole();
  const streamType = useAppSelector(s => s.player.streamType);
  const standalone = useAppSelector(s => s.sync.standalone);
  if (role !== 'follower' || streamType !== 'on-demand') return null;

  return (
    <Button
      variant="ghost"
      className={CONTROL_BUTTON}
      onClick={() => dispatch(setStandalone(!standalone))}
    >
      {standalone ? <RefreshCw className="size-3.5" /> : <Unlink className="size-3.5" />}
      {standalone ? 'Re-Sync with Leader' : 'Standalone Playback'}
    </Button>
  );
}

/** Shown above the video while a follower plays on their own. */
export function StandaloneBanner() {
  const standalone = useAppSelector(s => s.sync.standalone);
  if (!standalone) return null;

  return (
    <div className="bg-accent text-accent-foreground flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-center text-sm">
      <Unlink className="size-4 shrink-0" />
      <span>
        <b>Standalone Playback</b>: you're playing on your own, away from the leader.
      </span>
    </div>
  );
}
