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
import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import ConnectionLost from '@/components/ConnectionLost';
import JoinCard from '@/components/JoinCard';
import MediaToggles from '@/components/MediaToggles';
import RoomPanel from '@/components/RoomPanel';
import { StandaloneBanner, StandaloneToggle } from '@/components/Standalone';
import Stage from '@/components/Stage';
import { isRoomName } from '@/lib/party/ids';
import { party } from '@/lib/party/session';
import { useAppSelector } from '@/store';

/** A room: the join card until we're in, then the player with the participants panel. */
export default function Room() {
  const { room = '' } = useParams();
  const url = useAppSelector(s => s.player.connection!.url);
  const joined = useAppSelector(
    s => s.room.current?.room === room && s.room.current.phase === 'joined',
  );
  const valid = isRoomName(room);

  useEffect(() => {
    if (!valid) return;
    party.enter(url, room);
    return () => party.release(room);
  }, [url, room, valid]);

  if (!valid)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm">
        <p>
          "<b>{room}</b>" isn't a room name.
        </p>
        <Link to="/lobby" className="underline underline-offset-2">
          Back to the lobby
        </Link>
      </div>
    );

  return (
    <>
      {joined ? (
        <Stage
          panel={<RoomPanel />}
          leading={
            <>
              <MediaToggles />
              <StandaloneToggle />
            </>
          }
          banner={<StandaloneBanner />}
        />
      ) : (
        <JoinCard room={room} />
      )}
      <ConnectionLost />
    </>
  );
}
