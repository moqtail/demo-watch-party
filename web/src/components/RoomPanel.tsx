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
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, Crown, Link2, LogOut } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { party } from '@/lib/party/session';
import { RELAYS } from '@/lib/relays';
import { useAppSelector } from '@/store';
import type { Member } from '@/store/roomSlice';

/** Leader first, then in join order. */
const order = (a: Member, b: Member) =>
  (a.role === 'leader' ? 0 : 1) - (b.role === 'leader' ? 0 : 1) ||
  a.joinedAt - b.joinedAt ||
  a.id.localeCompare(b.id);

/** A link that opens this room, carrying the relay when it isn't the default one. */
function inviteLink(room: string, relayUrl: string): string {
  const base = `${location.origin}${location.pathname}#/room/${room}`;
  return relayUrl === RELAYS[0]?.url ? base : `${base}?relay=${encodeURIComponent(relayUrl)}`;
}

/** The side panel of a room: its name, an invite link, Leave, and who's watching. */
export default function RoomPanel() {
  const navigate = useNavigate();
  const current = useAppSelector(s => s.room.current);
  const peers = useAppSelector(s => s.room.peers);
  const relayUrl = useAppSelector(s => s.player.connection?.url ?? '');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  if (!current?.me) return null;
  const me = current.me;
  const members = [me, ...Object.values(peers)].sort(order);

  const copy = () => {
    navigator.clipboard
      .writeText(inviteLink(current.room, relayUrl))
      .then(() => setCopied(true))
      .catch(err => console.warn('[room] could not copy the invite link', err));
  };

  const leave = async () => {
    await party.leave();
    navigate('/lobby');
  };

  return (
    <aside className="bg-card limitedHeight:w-80 limitedHeight:self-stretch flex w-full shrink-0 flex-col overflow-hidden rounded-xl border shadow-sm">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 flex-col">
          <span className="text-muted-foreground text-[11px]">Room</span>
          <h2 className="truncate font-bold">{current.room}</h2>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="bg-muted ml-auto h-8 cursor-pointer"
              aria-label="Copy invite link"
              onClick={copy}
            >
              {copied ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{copied ? 'Copied!' : 'Copy invite link'}</TooltipContent>
        </Tooltip>
        <Button
          variant="ghost"
          className="bg-muted flex h-8 cursor-pointer items-center gap-2 text-xs"
          onClick={() => void leave()}
        >
          <LogOut className="size-3.5" />
          Leave
        </Button>
      </div>
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <h3 className="text-sm font-semibold">Participants</h3>
        <Badge variant="outline" className="text-muted-foreground tabular-nums">
          {members.length}
        </Badge>
      </div>
      <ul className="limitedHeight:max-h-none limitedHeight:flex-1 flex max-h-64 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
        {members.map(m => (
          <li key={m.id} className="flex items-center gap-3 rounded-md px-2 py-1.5">
            <span
              className="bg-muted grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold uppercase"
              aria-hidden
            >
              {m.name.slice(0, 1)}
            </span>
            <span className="min-w-0 truncate text-sm">
              {m.name}
              {m.id === me.id && <span className="text-muted-foreground"> (you)</span>}
            </span>
            {m.role === 'leader' && (
              <Badge size="sm" className="ml-auto gap-1">
                <Crown className="size-2.5" />
                Leader
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
