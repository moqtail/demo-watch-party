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
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Crown, MicOff, Unlink, Volume2, VolumeX } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { roomMedia } from '@/lib/media/room-media';
import { party } from '@/lib/party/session';
import { cn } from '@/lib/utils';
import { useAppDispatch, useAppSelector } from '@/store';
import { setPeerMuted } from '@/store/mediaSlice';
import type { Member } from '@/store/roomSlice';

/** Our own camera, from the local stream. */
function LocalVideo() {
  const stream = useSyncExternalStore(roomMedia.subscribe, roomMedia.getLocalStream);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  if (!stream) return null;
  return (
    <video
      ref={ref}
      className="absolute inset-0 size-full -scale-x-100 object-cover"
      autoPlay
      muted
      playsInline
    />
  );
}

/** Someone else's camera: their decoder draws on this canvas once it has a frame. */
function RemoteVideo({ id, on }: { id: string; on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hasFrame, setHasFrame] = useState(false);
  useEffect(() => roomMedia.attachTile(id, ref.current!, () => setHasFrame(true)), [id]);
  useEffect(() => {
    if (!on) setHasFrame(false);
  }, [on]);
  return (
    <canvas
      ref={ref}
      className={cn('absolute inset-0 size-full object-cover', !(on && hasFrame) && 'invisible')}
    />
  );
}

/** Up to two initials: "Merve Gül" → "MG", "alice" → "A". */
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => [...word][0] ?? '')
    .join('')
    .toUpperCase();

/**
 * A participant: a circle with their initials, or their camera when it's on (at most 14rem wide),
 * with their name and mic under it. Speaking lights a ring, and makes the circle pulse. We can mute
 * anyone else here; the leader can hand over.
 *
 * The same canvas stays mounted in both shapes: their receiver, which also plays their mic, keeps
 * its subscriptions when the camera goes on or off.
 */
export default function ParticipantTile({
  member,
  isMe,
  meLeading,
}: {
  member: Member;
  isMe: boolean;
  meLeading: boolean;
}) {
  const dispatch = useAppDispatch();
  const speaking = useAppSelector(s => !!s.media.speaking[isMe ? 'me' : member.id]);
  const muted = useAppSelector(s => !!s.media.muted[member.id]);
  const localCam = useAppSelector(s => s.media.cam === 'on');
  const video = isMe ? localCam : member.cam;
  const talking = speaking && member.mic;
  const leader = member.role === 'leader';

  return (
    <li
      className={cn(
        'flex min-w-0 flex-col items-center gap-1',
        video ? 'w-[calc(50%-0.375rem)] max-w-56' : 'w-20',
      )}
    >
      <div className={cn('relative', video ? 'w-full' : 'size-14')}>
        {talking && !video && (
          <span
            className="absolute -inset-1 animate-pulse rounded-full bg-green-500/40"
            aria-hidden
          />
        )}
        <div
          className={cn(
            'bg-muted-foreground/15 relative overflow-hidden ring-2 ring-transparent transition-shadow',
            video ? 'aspect-video w-full rounded-lg' : 'size-full rounded-full',
            talking && 'ring-green-500',
          )}
        >
          {!video && (
            <span
              className="absolute inset-0 grid place-items-center text-lg font-semibold"
              aria-hidden
            >
              {initials(member.name)}
            </span>
          )}
          {isMe ? <LocalVideo /> : <RemoteVideo id={member.id} on={member.cam} />}
        </div>

        {video ? (
          (leader || member.standalone) && (
            <span className="absolute top-1.5 left-1.5 flex gap-1">
              {leader && (
                <Badge size="sm" className="gap-1">
                  <Crown className="size-2.5" />
                  Leader
                </Badge>
              )}
              {member.standalone && (
                <Badge size="sm" variant="secondary" className="gap-1">
                  <Unlink className="size-2.5" />
                  Standalone
                </Badge>
              )}
            </span>
          )
        ) : (
          <>
            {leader && (
              <span
                className="bg-primary text-primary-foreground absolute -top-1 -right-1 grid size-5 place-items-center rounded-full"
                title="Leader"
              >
                <Crown className="size-3" />
                <span className="sr-only">Leader</span>
              </span>
            )}
            {member.standalone && (
              <span
                className="bg-secondary text-secondary-foreground absolute -top-1 -left-1 grid size-5 place-items-center rounded-full"
                title="Standalone"
              >
                <Unlink className="size-3" />
                <span className="sr-only">Standalone</span>
              </span>
            )}
          </>
        )}

        {!isMe && member.mic && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="secondary"
                size="icon-xs"
                className={cn(
                  'absolute cursor-pointer opacity-80 hover:opacity-100',
                  video ? 'top-1.5 right-1.5' : '-right-1.5 -bottom-1 size-6 rounded-full',
                )}
                aria-label={muted ? `Unmute ${member.name}` : `Mute ${member.name}`}
                onClick={() => dispatch(setPeerMuted({ id: member.id, muted: !muted }))}
              >
                {muted ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{muted ? 'Unmute for me' : 'Mute for me'}</TooltipContent>
          </Tooltip>
        )}
      </div>

      <span className="flex w-full min-w-0 items-center justify-center gap-1 text-xs">
        {!member.mic && (
          <MicOff className="text-muted-foreground size-3 shrink-0" aria-label="Mic off" />
        )}
        <span className="min-w-0 truncate">
          {member.name}
          {isMe && <span className="text-muted-foreground"> (you)</span>}
        </span>
      </span>
      {meLeading && !isMe && (
        <Button
          variant="secondary"
          size="xs"
          className="h-5 cursor-pointer px-1.5 text-[10px]"
          aria-label={`Make ${member.name} the leader`}
          onClick={() => party.handOver(member.id)}
        >
          Make leader
        </Button>
      )}
    </li>
  );
}
