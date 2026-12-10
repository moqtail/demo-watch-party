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
import { relayHost, type Relay } from '@/lib/relays';

const SAMPLES = 10;
const INTERVAL_MS = 1000;

/**
 * Pings each relay once a second over HTTPS (`https://<host>:443/?uuid=<random>`) and returns the
 * average of the last 10 round trips per relay value, in ms. A relay that never answers has no entry.
 */
export function useRelayPings(relays: readonly Relay[], enabled = true): Record<string, number> {
  const [pings, setPings] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!enabled) return;
    const samples = new Map<string, number[]>();
    let stopped = false;

    const ping = async (relay: Relay) => {
      const host = relayHost(relay.url);
      if (!host) return;
      const url = `https://${host}:443/?uuid=${crypto.randomUUID()}`;
      const started = performance.now();
      try {
        // no-cors: only the timing matters, and the relay doesn't need to allow this origin
        await fetch(url, { cache: 'no-store', mode: 'no-cors' });
      } catch {
        return;
      }
      const entry = performance.getEntriesByName(url, 'resource').at(-1);
      // The resource timing buffer fills up after a few minutes; fall back to our own clock
      const ms = entry?.duration || performance.now() - started;
      if (stopped) return;
      const list = samples.get(relay.value) ?? [];
      list.push(ms);
      if (list.length > SAMPLES) list.shift();
      samples.set(relay.value, list);
      const avg = list.reduce((a, b) => a + b, 0) / list.length;
      setPings(prev => ({ ...prev, [relay.value]: avg }));
    };

    const tick = () => relays.forEach(relay => void ping(relay));
    tick();
    const id = setInterval(tick, INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [relays, enabled]);

  return pings;
}

/** The fastest relay, except that a lower `weight` wins when latencies are within 25%. */
export function bestRelay(relays: readonly Relay[], pings: Record<string, number>) {
  let best: { relay: Relay; ms: number } | undefined;
  for (const relay of relays) {
    const ms = pings[relay.value];
    if (ms === undefined) continue;
    if (!best) {
      best = { relay, ms };
      continue;
    }
    const close = Math.max(ms, best.ms) <= Math.min(ms, best.ms) * 1.25;
    if (close ? relay.weight < best.relay.weight : ms < best.ms) best = { relay, ms };
  }
  return best?.relay;
}
