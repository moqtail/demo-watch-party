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
import { useId, useSyncExternalStore } from 'react';
import { Download, RotateCcw, Trash2 } from 'lucide-react';
import Field from '@/components/Settings/Field';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { saveResearch, syncLog } from '@/lib/research';
import { useAppDispatch, useAppSelector } from '@/store';
import { setResearch, setSyncConfig, SYNC_DEFAULTS } from '@/store/syncSlice';

/**
 * Research mode: one switch. On, it shows the sync tuning, the sync-delta log and the metrics
 * overlay on the video; off, none of it shows and nothing is logged.
 */
export default function ResearchTab() {
  const dispatch = useAppDispatch();
  const id = useId();
  const research = useAppSelector(s => s.sync.research);
  const config = useAppSelector(s => s.sync.config);
  const samples = useSyncExternalStore(syncLog.subscribe, syncLog.size);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={id}>Research mode</Label>
          <p className="text-muted-foreground text-xs">
            Sync tuning, a sync-delta log you can download, and a metrics overlay on the video.
            Remembered on this device; <code>?research=1</code> in the link turns it on too.
          </p>
        </div>
        <Switch
          id={id}
          className="cursor-pointer"
          checked={research}
          onCheckedChange={on => {
            dispatch(setResearch(on));
            saveResearch(on);
          }}
        />
      </div>

      {research && (
        <>
          <Separator />
          <h3 className="text-sm font-semibold">Sync (followers)</h3>
          <Field
            label="Deadzone"
            description="Drift up to this is left alone."
            value={config.deadzone}
            min={0}
            max={1}
            step={0.05}
            suffix="s"
            onCommit={v => dispatch(setSyncConfig({ deadzone: v }))}
          />
          <Field
            label="Skip threshold"
            description="Past this drift, the follower jumps to the leader instead of pacing."
            value={config.skipThreshold}
            min={0.3}
            max={5}
            step={0.1}
            suffix="s"
            onCommit={v => dispatch(setSyncConfig({ skipThreshold: v }))}
          />
          <Field
            label="Pacing rate"
            description="In between, play this much faster or slower (0.1 = ±10%)."
            value={config.pacingRate}
            min={0.01}
            max={0.5}
            step={0.01}
            onCommit={v => dispatch(setSyncConfig({ pacingRate: v }))}
          />
          <Field
            label="State interval (leader)"
            description="How often the leader repeats its playback state."
            value={config.stateIntervalMs}
            min={100}
            max={2000}
            step={50}
            suffix="ms"
            onCommit={v => dispatch(setSyncConfig({ stateIntervalMs: v }))}
          />
          <Button
            variant="ghost"
            size="sm"
            className="bg-muted cursor-pointer self-start text-xs"
            onClick={() => dispatch(setSyncConfig(SYNC_DEFAULTS))}
          >
            <RotateCcw className="size-3.5" />
            Reset to defaults
          </Button>

          <Separator />
          <h3 className="text-sm font-semibold">Sync-delta log</h3>
          <p className="text-muted-foreground text-xs">
            One row per leader state a follower receives: time (ms), drift (s), and 1 when it
            jumped. <b className="text-foreground tabular-nums">{samples}</b> rows so far.
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="cursor-pointer"
              disabled={!samples}
              onClick={() => syncLog.download()}
            >
              <Download className="size-3.5" />
              Download CSV
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="bg-muted cursor-pointer"
              disabled={!samples}
              onClick={() => syncLog.clear()}
            >
              <Trash2 className="size-3.5" />
              Clear
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
