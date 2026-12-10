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
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, ChevronsUpDownIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { bestRelay, useRelayPings } from '@/hooks/use-relay-pings';
import { availableRelays, relayOverride, type Relay } from '@/lib/relays';
import { cn } from '@/lib/utils';

/** Without any ping answer after this long, take the first relay anyway. */
const FALLBACK_MS = 3000;

function PingBadge({ ms }: { ms: number | undefined }) {
  const color =
    ms === undefined
      ? 'text-muted-foreground'
      : ms < 150
        ? 'text-green-500'
        : ms < 300
          ? 'text-yellow-500'
          : 'text-red-500';
  return (
    <Badge variant="outline" className={cn('bg-background ml-auto tabular-nums', color)}>
      {ms === undefined ? '…' : <b>{Math.round(ms)}</b>}ms
    </Badge>
  );
}

interface RelaySelectionProps {
  onRelayChange: (relay: Relay | undefined) => void;
  hidden?: boolean;
}

/** ABR's relay combobox: a live ping per relay, and the best one picked until the user picks. */
export default function RelaySelection({ onRelayChange, hidden }: RelaySelectionProps) {
  const relays = useMemo(availableRelays, []);
  const pings = useRelayPings(relays, !hidden);
  const [open, setOpen] = useState(false);
  // `?relay=` wins outright, as if the user had picked it
  const [value, setValue] = useState<string | undefined>(() => relayOverride()?.value);
  const userPicked = useRef(value !== undefined);

  useEffect(() => {
    if (userPicked.current) return;
    const best = bestRelay(relays, pings);
    if (best) setValue(best.value);
  }, [relays, pings]);

  useEffect(() => {
    const id = setTimeout(() => setValue(v => v ?? relays[0]?.value), FALLBACK_MS);
    return () => clearTimeout(id);
  }, [relays]);

  const selected = relays.find(r => r.value === value);
  useEffect(() => onRelayChange(selected), [selected, onRelayChange]);

  if (hidden) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full cursor-pointer justify-between"
        >
          <span className="truncate">{selected?.name ?? 'Finding the closest relay…'}</span>
          <PingBadge ms={selected ? pings[selected.value] : undefined} />
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
        <Command>
          <CommandInput placeholder="Search relays…" />
          <CommandList>
            <CommandEmpty>No relay found.</CommandEmpty>
            <CommandGroup>
              {relays.map(relay => (
                <CommandItem
                  key={relay.value}
                  value={`${relay.name} ${relay.url}`}
                  className="cursor-pointer"
                  onSelect={() => {
                    userPicked.current = true;
                    setValue(relay.value);
                    setOpen(false);
                  }}
                >
                  <CheckIcon className={cn(relay.value === value ? 'opacity-100' : 'opacity-0')} />
                  <span className="truncate">{relay.name}</span>
                  <PingBadge ms={pings[relay.value]} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
