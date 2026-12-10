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
import { getQueryParam } from '@/lib/utils';

export interface Relay {
  name: string;
  value: string;
  url: string;
  /** Lower wins when latencies are within 25% of each other. */
  weight: number;
}

export const RELAYS: Relay[] = [
  { name: 'MOQtail relay (global)', value: 'global', url: 'moqt://relay.moqtail.dev', weight: 10 },
  ...(import.meta.env.DEV
    ? [{ name: 'Localhost (DEV)', value: 'local', url: 'moqt://localhost:4433', weight: 0 }]
    : []),
];

/** The `?relay=<url>` override, as a relay entry, or undefined when there is none. */
export function relayOverride(): Relay | undefined {
  const url = getQueryParam('relay')?.trim();
  if (!url) return undefined;
  return { name: `Custom (${relayHost(url) ?? url})`, value: 'custom', url, weight: 0 };
}

/** The relays to offer: the override first when given, then the configured list. */
export function availableRelays(): Relay[] {
  const custom = relayOverride();
  return custom ? [custom, ...RELAYS] : RELAYS;
}

/** Whether `url` looks like a relay address: `moqt://` or `https://` and a host. */
export function isRelayUrl(url: string): boolean {
  return /^(moqt|https):\/\//i.test(url.trim()) && relayHost(url) !== undefined;
}

/** The host name of a relay URL in any scheme, or undefined when it can't be parsed. */
export function relayHost(url: string): string | undefined {
  try {
    return new URL(url.replace(/^[a-z][\w+.-]*:\/\//i, 'https://')).hostname || undefined;
  } catch {
    return undefined;
  }
}
