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

/**
 * A participant: their camera (or initial), name, role and mic. Speaking lights the ring. We can
 * mute anyone else here; the leader can hand over.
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
  const showsVideo = isMe ? localCam : member.cam;

  return (
    <li
      className={cn(
        'bg-muted relative aspect-video overflow-hidden rounded-lg ring-2 ring-transparent transition-shadow',
        speaking && member.mic && 'ring-green-500',
      )}
    >
      {!showsVideo && (
        <span
          className="bg-background/60 absolute top-1/2 left-1/2 grid size-10 -translate-1/2 place-items-center rounded-full text-lg font-semibold uppercase"
          aria-hidden
        >
          {member.name.slice(0, 1)}
        </span>
      )}
      {isMe ? <LocalVideo /> : <RemoteVideo id={member.id} on={member.cam} />}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-1 p-1.5">
        <span className="flex gap-1">
          {member.role === 'leader' && (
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
        {!isMe && member.mic && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="secondary"
                size="icon-xs"
                className="cursor-pointer opacity-80 hover:opacity-100"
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

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-linear-to-t from-black/70 to-transparent p-1.5 pt-4 text-xs text-white">
        {!member.mic && <MicOff className="size-3 shrink-0 opacity-80" aria-label="Mic off" />}
        <span className="min-w-0 truncate">
          {member.name}
          {isMe && <span className="opacity-70"> (you)</span>}
        </span>
        {meLeading && !isMe && (
          <Button
            variant="secondary"
            size="xs"
            className="ml-auto h-5 cursor-pointer px-1.5 text-[10px]"
            aria-label={`Make ${member.name} the leader`}
            onClick={() => party.handOver(member.id)}
          >
            Make leader
          </Button>
        )}
      </div>
    </li>
  );
}
