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
import { Link, useNavigate } from 'react-router';
import { CgSpinner } from 'react-icons/cg';
import { Plus, Tv, Users } from 'lucide-react';
import ConnectionLost from '@/components/ConnectionLost';
import { CONTROL_BUTTON } from '@/components/controls';
import ThemeToggle from '@/components/ThemeToggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isRoomName, randomRoomName, ROOM_MAX, toRoomSlug } from '@/lib/party/ids';
import { party } from '@/lib/party/session';
import { relayHost } from '@/lib/relays';
import { useAppSelector } from '@/store';

/**
 * The rooms that exist right now, found through the relay alone: every member of a room publishes
 * a `party` track under `moqtail/watch-party/<room>/<userId>/`, and the lobby counts them.
 */
export default function Lobby() {
  const navigate = useNavigate();
  const url = useAppSelector(s => s.player.connection!.url);
  const name = useAppSelector(s => s.room.name);
  const status = useAppSelector(s => s.room.lobby.status);
  const rooms = useAppSelector(s => s.room.lobby.rooms);
  const [newRoom, setNewRoom] = useState(randomRoomName);

  useEffect(() => {
    party.connect(url).catch(() => {}); // a failure shows the Connection lost dialog
  }, [url]);

  const list = Object.entries(rooms).sort(([a, n], [b, m]) => m - n || a.localeCompare(b));
  const slug = toRoomSlug(newRoom).replace(/^-+|-+$/g, '');
  const valid = isRoomName(slug);
  const exists = valid && slug in rooms;

  const open = (room: string) => navigate(`/room/${room}`);

  return (
    <div className="flex h-full w-full justify-center overflow-y-auto px-4 py-8">
      <div className="my-auto flex w-full max-w-md flex-col gap-6">
        <header className="flex items-center gap-3">
          <img src="/moqtail-notext.svg" alt="" width={40} height={40} className="size-10" />
          <div className="flex min-w-0 flex-col">
            <h1 className="text-xl font-bold">Watch Party</h1>
            <span className="text-muted-foreground truncate text-xs">
              Hi, <b className="text-foreground">{name}</b> · {relayHost(url) ?? url} ·{' '}
              <Link to="/" className="underline underline-offset-2">
                change
              </Link>
            </span>
          </div>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </header>

        <section className="bg-card overflow-hidden rounded-xl border shadow-sm">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <h2 className="text-sm font-semibold">Rooms</h2>
            {status === 'ready' && (
              <span className="text-muted-foreground ml-auto flex items-center gap-1.5 text-xs">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-green-500" />
                </span>
                Live
              </span>
            )}
          </div>
          {status !== 'ready' ? (
            <div className="text-muted-foreground flex items-center justify-center gap-2 px-4 py-10 text-sm">
              <CgSpinner className="size-5 animate-spin" />
              Connecting to the relay…
            </div>
          ) : list.length === 0 ? (
            <div className="text-muted-foreground px-4 py-10 text-center text-sm">
              No rooms yet. Start one below.
            </div>
          ) : (
            <ul className="max-h-80 divide-y overflow-y-auto">
              {list.map(([room, count]) => (
                <li key={room} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 truncate font-medium">{room}</span>
                  <Badge
                    variant="outline"
                    className="text-muted-foreground ml-auto gap-1 tabular-nums"
                    title={`${count} ${count === 1 ? 'person' : 'people'}`}
                  >
                    <Users className="size-3" />
                    {count}
                  </Badge>
                  <Button size="sm" className="cursor-pointer" onClick={() => open(room)}>
                    Join
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <form
          className="flex flex-col gap-1.5"
          onSubmit={e => {
            e.preventDefault();
            if (valid) open(slug);
          }}
        >
          <Label htmlFor="new-room">Start a room</Label>
          <div className="flex gap-2">
            <Input
              id="new-room"
              value={newRoom}
              maxLength={ROOM_MAX}
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              placeholder="movie-night"
              onChange={e => setNewRoom(e.target.value)}
            />
            <Button type="submit" className="cursor-pointer" disabled={!valid}>
              <Plus />
              {exists ? 'Join' : 'Create'}
            </Button>
          </div>
          <p className="text-muted-foreground h-4 text-xs">
            {newRoom && !valid
              ? 'Use letters, digits and dashes.'
              : exists
                ? `"${slug}" already exists: you'll join it.`
                : newRoom && slug !== newRoom
                  ? `Room name: ${slug}`
                  : ''}
          </p>
        </form>

        <Button
          variant="ghost"
          className={`${CONTROL_BUTTON} self-center`}
          onClick={() => navigate('/watch')}
        >
          <Tv className="size-3.5" />
          Watch alone
        </Button>
      </div>
      <ConnectionLost />
    </div>
  );
}
