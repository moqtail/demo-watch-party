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
import { CheckIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useRoomRole } from '@/hooks/use-room-role';
import { CHANNELS, type Channel } from '@/lib/channels';
import { cn } from '@/lib/utils';
import { useAppDispatch, useAppSelector } from '@/store';
import { setChannel } from '@/store/playerSlice';

export function KindBadge({ kind }: { kind: Channel['kind'] }) {
  return kind === 'live' ? (
    <Badge size="sm" className="bg-red-600 font-bold text-white">
      LIVE
    </Badge>
  ) : (
    <Badge size="sm" variant="outline" className="text-muted-foreground font-bold">
      VOD
    </Badge>
  );
}

/** The channels as a searchable list; choosing one switches the player to it. */
export default function ChannelList({
  onSelected,
  className,
}: {
  onSelected?: (channel: Channel) => void;
  className?: string;
}) {
  const dispatch = useAppDispatch();
  const current = useAppSelector(s => s.player.channelId);
  // A follower plays the leader's channel
  const locked = useRoomRole() === 'follower';

  return (
    <Command className={className}>
      <CommandInput placeholder="Search channels…" />
      <CommandList>
        <CommandEmpty>No channel found.</CommandEmpty>
        {locked && (
          <p className="text-muted-foreground px-3 pt-2 text-xs">The leader chooses the channel.</p>
        )}
        <CommandGroup>
          {CHANNELS.map(channel => (
            <CommandItem
              key={channel.id}
              value={`${channel.label} ${channel.namespace}`}
              disabled={locked}
              className="cursor-pointer"
              onSelect={() => {
                dispatch(setChannel(channel.id));
                onSelected?.(channel);
              }}
            >
              <CheckIcon className={cn(channel.id === current ? 'opacity-100' : 'opacity-0')} />
              <span>{channel.label}</span>
              <span className="text-muted-foreground hidden font-mono text-[10px] sm:inline">
                {channel.namespace}
              </span>
              <span className="ml-auto">
                <KindBadge kind={channel.kind} />
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
