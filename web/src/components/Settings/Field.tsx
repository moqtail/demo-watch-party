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
import { useEffect, useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';

interface FieldProps {
  label: string;
  description?: React.ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  /** Called with a clamped value on slider release, input blur or Enter. */
  onCommit: (value: number) => void;
}

const decimals = (step: number) => (step.toString().split('.')[1] ?? '').length;

/** ABR's number setting: a label with the value, then a slider and a number input. */
export default function Field({
  label,
  description,
  value,
  min,
  max,
  step,
  suffix,
  onCommit,
}: FieldProps) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setDraft(value);
    setText(String(value));
  }, [value]);

  const commit = (raw: number) => {
    const rounded = Number((Math.round(raw / step) * step).toFixed(decimals(step)));
    const next = Number.isFinite(rounded) ? Math.min(max, Math.max(min, rounded)) : value;
    setDraft(next);
    setText(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="font-mono text-sm tabular-nums">
          {draft.toFixed(decimals(step))}
          {suffix}
        </span>
      </div>
      {description && <p className="text-muted-foreground text-xs">{description}</p>}
      <div className="flex items-center gap-3">
        <Slider
          className="flex-1"
          min={min}
          max={max}
          step={step}
          value={[draft]}
          onValueChange={([v]) => {
            setDraft(v);
            setText(String(v));
          }}
          onValueCommit={([v]) => commit(v)}
        />
        <Input
          id={id}
          type="number"
          className="w-20"
          min={min}
          max={max}
          step={step}
          value={text}
          onChange={e => setText(e.target.value)}
          onBlur={() => commit(Number(text))}
          onKeyDown={e => {
            if (e.key === 'Enter') commit(Number(text));
          }}
        />
      </div>
    </div>
  );
}
