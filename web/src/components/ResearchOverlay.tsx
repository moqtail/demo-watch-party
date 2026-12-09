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
import { bufferAhead } from '@/lib/party/sync';
import { getPlayerElement } from '@/lib/player-element';
import { useAppSelector } from '@/store';

const REFRESH_MS = 250;

/** Research mode's numbers over the video: drift, rate, zone, rendition and buffer ahead. */
export default function ResearchOverlay() {
  const research = useAppSelector(s => s.sync.research);
  const status = useAppSelector(s => s.sync.status);
  const rendition = useAppSelector(s => s.player.rendition);
  const [video, setVideo] = useState({ buffer: 0, rate: 1, time: 0 });

  useEffect(() => {
    if (!research) return;
    const id = setInterval(() => {
      const el = getPlayerElement();
      if (el)
        setVideo({
          buffer: bufferAhead(el),
          rate: el.playbackRate,
          time: Number.isFinite(el.currentTime) ? el.currentTime : 0,
        });
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [research]);

  if (!research) return null;
  const rows: [string, string][] = [
    [
      'drift',
      status ? `${status.drift >= 0 ? '+' : ''}${(status.drift * 1000).toFixed(0)} ms` : '–',
    ],
    ['zone', status?.zone ?? '–'],
    ['rate', `${video.rate.toFixed(2)}×`],
    ['time', `${video.time.toFixed(2)} s`],
    ['buffer', `${video.buffer.toFixed(2)} s`],
    ['rendition', rendition ?? '–'],
  ];

  return (
    <dl
      className="pointer-events-none absolute top-3 right-3 grid grid-cols-[auto_auto] gap-x-3 rounded-md bg-black/60 px-2.5 py-1.5 font-mono text-[11px] text-white tabular-nums"
      aria-label="Research metrics"
    >
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="opacity-70">{name}</dt>
          <dd className="text-right">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
