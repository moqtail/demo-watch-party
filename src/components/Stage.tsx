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
import { useEffect, useState, type ReactNode } from 'react';
import ChannelPicker from '@/components/ChannelPicker';
import PlayerArea from '@/components/PlayerArea';
import Settings from '@/components/Settings';
import StatusPill from '@/components/StatusPill';
import ThemeToggle from '@/components/ThemeToggle';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store';

const READY = ['ready', 'playing', 'paused', 'stalled', 'ended'];

/**
 * ABR's Stage: the video, then a row of controls that fades in once the first player is ready.
 * `panel` (a room's participants) sits below the video, or next to it on wide but short screens.
 * `leading` goes first in the control row, and `banner` above the video.
 */
export default function Stage({
  panel,
  leading,
  banner,
}: {
  panel?: ReactNode;
  leading?: ReactNode;
  banner?: ReactNode;
}) {
  const state = useAppSelector(s => s.player.state);
  // Stays true across channel switches, so the controls don't blink while the next one loads
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (READY.includes(state)) setReady(true);
  }, [state]);

  return (
    <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto">
      <div className="limitedHeight:flex-row limitedHeight:max-w-full! flex h-full w-full flex-col justify-center-safe gap-12 px-6 py-6">
        {/* Stacked, nothing shrinks and the page scrolls; side by side, the video gives way */}
        <div className="limitedHeight:flex-1 limitedHeight:min-h-0 flex w-full shrink-0 flex-col justify-center gap-4">
          {banner}
          <PlayerArea />
          <div
            className={cn(
              'flex w-full shrink-0 flex-row flex-wrap items-center justify-center gap-2 text-center transition-all duration-300 sm:px-8',
              ready ? 'opacity-100' : 'opacity-0',
            )}
          >
            {leading}
            <Settings />
            <ChannelPicker />
            <StatusPill />
            <ThemeToggle />
          </div>
        </div>
        {panel}
      </div>
    </div>
  );
}
