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
import { CgSpinner } from 'react-icons/cg';
import { Mic, MicOff, Video, VideoOff, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { CONTROL_BUTTON } from '@/components/controls';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { canSendAudio, canSendVideo } from '@/lib/media/codecs';
import { roomMedia } from '@/lib/media/room-media';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store';
import type { DeviceState } from '@/store/mediaSlice';

function Toggle({
  state,
  supported,
  onIcon,
  offIcon,
  label,
  onToggle,
}: {
  state: DeviceState;
  supported: boolean;
  onIcon: LucideIcon;
  offIcon: LucideIcon;
  label: string;
  onToggle: (on: boolean) => void;
}) {
  const Icon = state === 'on' ? onIcon : offIcon;
  const button = (
    <Button
      variant="ghost"
      className={cn(CONTROL_BUTTON, state === 'on' && 'text-primary')}
      disabled={!supported || state === 'starting'}
      aria-pressed={state === 'on'}
      onClick={() => onToggle(state !== 'on')}
    >
      {state === 'starting' ? (
        <CgSpinner className="size-3.5 animate-spin" />
      ) : (
        <Icon className="size-3.5" />
      )}
      {label}
    </Button>
  );
  if (supported) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{button}</span>
      </TooltipTrigger>
      <TooltipContent>This browser can't send it</TooltipContent>
    </Tooltip>
  );
}

/** Our webcam and mic in a room; a failure to start one shows as a toast. */
export default function MediaToggles() {
  const cam = useAppSelector(s => s.media.cam);
  const mic = useAppSelector(s => s.media.mic);
  const error = useAppSelector(s => s.media.error);

  useEffect(() => {
    if (error) toast.error(error, { id: 'media-error' });
  }, [error]);

  return (
    <>
      <Toggle
        state={cam}
        supported={canSendVideo()}
        onIcon={Video}
        offIcon={VideoOff}
        label="Camera"
        onToggle={on => void roomMedia.setCamera(on)}
      />
      <Toggle
        state={mic}
        supported={canSendAudio()}
        onIcon={Mic}
        offIcon={MicOff}
        label="Mic"
        onToggle={on => void roomMedia.setMic(on)}
      />
    </>
  );
}
