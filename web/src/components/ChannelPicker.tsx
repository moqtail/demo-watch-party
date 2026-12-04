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
import { useState } from 'react';
import { Lock, Pencil, Tv } from 'lucide-react';
import ChannelList from '@/components/ChannelList';
import { CONTROL_BUTTON } from '@/components/controls';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useRoomRole } from '@/hooks/use-room-role';
import { channelById } from '@/lib/channels';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store';

/**
 * ABR's button pair: the current channel, and an edit button; both open the channel list.
 * A follower sees the leader's channel and can't change it.
 */
export default function ChannelPicker() {
  const [open, setOpen] = useState(false);
  const channel = channelById(useAppSelector(s => s.player.channelId));
  const follower = useRoomRole() === 'follower';

  if (follower)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button gets no pointer events: the tooltip hangs on this wrapper */}
          <span tabIndex={0} className="rounded-md">
            <Button variant="ghost" className={CONTROL_BUTTON} disabled>
              <Tv className="size-3.5" />
              <span>{channel?.label ?? 'Waiting for the leader'}</span>
              <Lock className="size-3" />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>The leader chooses the channel</TooltipContent>
      </Tooltip>
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="flex overflow-hidden rounded-md">
          <Button
            variant="ghost"
            className={cn(CONTROL_BUTTON, 'rounded-r-none')}
            onClick={() => setOpen(o => !o)}
          >
            <Tv className="size-3.5" />
            <span>{channel?.label ?? 'Choose a channel'}</span>
          </Button>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="bg-muted h-8 cursor-pointer rounded-l-none border-l"
              aria-label="Change channel"
            >
              <Pencil className="size-3.5" />
            </Button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent className="w-80 p-0" align="center">
        <ChannelList onSelected={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
