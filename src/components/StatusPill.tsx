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
import type { PlayerState } from 'moqtail/player';
import { useRoomRole } from '@/hooks/use-room-role';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store';

const DOT: Partial<Record<PlayerState, string>> = {
  playing: 'bg-green-500',
  paused: 'bg-neutral-400',
  ended: 'bg-neutral-400',
  stalled: 'bg-yellow-500',
  connecting: 'bg-yellow-500 animate-pulse',
  ready: 'bg-yellow-500',
  reconnecting: 'bg-orange-500 animate-pulse',
  error: 'bg-red-500',
};

/**
 * Our role in a room · how a VOD follower keeps up · player state · live or on-demand · the
 * playing rendition, when known. Always one line: phones leave the rendition out, and what still
 * doesn't fit ends in an ellipsis.
 */
export default function StatusPill() {
  const state = useAppSelector(s => s.player.state);
  const streamType = useAppSelector(s => s.player.streamType);
  const rendition = useAppSelector(s => s.player.rendition);
  const standalone = useAppSelector(s => s.sync.standalone);
  const zone = useAppSelector(s => s.sync.status?.zone);
  const role = useRoomRole();
  const sync =
    role !== 'follower' || streamType !== 'on-demand'
      ? null
      : standalone
        ? 'standalone'
        : zone === 'stay'
          ? 'in sync'
          : zone
            ? 'catching up'
            : null;
  const parts = [
    { text: role },
    { text: sync },
    { text: state },
    { text: streamType === 'unknown' ? null : streamType },
    { text: rendition, wide: true },
  ].filter(part => part.text);

  return (
    <div
      className="bg-muted text-muted-foreground flex h-8 max-w-full min-w-0 items-center gap-2 rounded-full px-3 font-mono text-[11px] tabular-nums"
      aria-live="polite"
    >
      <span className={cn('size-2 shrink-0 rounded-full', DOT[state] ?? 'bg-neutral-500')} />
      <span className="truncate">
        {parts.map((part, i) => (
          <span key={i} className={cn(part.wide && 'max-sm:hidden')}>
            {i > 0 && ' · '}
            {part.text}
          </span>
        ))}
      </span>
    </div>
  );
}
