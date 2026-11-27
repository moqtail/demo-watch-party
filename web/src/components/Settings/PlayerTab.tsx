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
import Field from '@/components/Settings/Field';
import { Separator } from '@/components/ui/separator';
import { useAppDispatch, useAppSelector } from '@/store';
import { setTargetLatency, TARGET_LATENCY } from '@/store/playerSlice';

export default function PlayerTab() {
  const dispatch = useAppDispatch();
  const targetLatency = useAppSelector(s => s.player.targetLatency);
  const streamType = useAppSelector(s => s.player.streamType);

  return (
    <div className="flex flex-col gap-4">
      <Field
        label="Live target latency"
        description={
          <>
            How far behind the live edge to play, when the channel's catalog doesn't set it.{' '}
            {streamType === 'live'
              ? 'Changing it restarts the stream.'
              : 'Takes effect on the next live channel.'}
          </>
        }
        value={targetLatency}
        min={TARGET_LATENCY.min}
        max={TARGET_LATENCY.max}
        step={TARGET_LATENCY.step}
        suffix="s"
        onCommit={v => dispatch(setTargetLatency(v))}
      />
      <Separator />
    </div>
  );
}
