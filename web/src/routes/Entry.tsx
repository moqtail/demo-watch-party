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
import { useCallback, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ChevronDown } from 'lucide-react';
import { MdWarning } from 'react-icons/md';
import RelaySelection from '@/components/RelaySelection';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apisAvailable as checkApis } from '@/lib/browser';
import { cleanName, NAME_MAX } from '@/lib/party/ids';
import { party } from '@/lib/party/session';
import { loadProfile, saveProfile } from '@/lib/profile';
import { isRelayUrl, type Relay } from '@/lib/relays';
import { cn } from '@/lib/utils';
import { useAppDispatch, useAppSelector } from '@/store';
import { setConnection } from '@/store/playerSlice';
import { setName } from '@/store/roomSlice';

const BUILD_COMMIT = import.meta.env.VITE_BUILD_COMMIT ?? 'dev';
const BUILD_DATE = import.meta.env.VITE_BUILD_DATE ?? 'local';

/** Where a guarded page sent us from (an invite link, say), to go back after this page. */
export interface EntryState {
  next?: string;
}

export default function Entry() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const profile = useMemo(loadProfile, []);
  const storedName = useAppSelector(s => s.room.name);
  const connection = useAppSelector(s => s.player.connection);
  const [relay, setRelay] = useState<Relay>();
  const [apisAvailable] = useState(checkApis);
  const [name, setNameInput] = useState(storedName || profile.name);
  const [customRelay, setCustomRelay] = useState(profile.customRelay);
  const [advancedOpen, setAdvancedOpen] = useState(profile.customRelay !== '');
  const onRelayChange = useCallback((r: Relay | undefined) => setRelay(r), []);

  const custom = customRelay.trim();
  const customValid = custom === '' || isRelayUrl(custom);
  const relayUrl = custom && customValid ? custom : relay?.url;
  const cleaned = cleanName(name);
  const next = (location.state as EntryState | null)?.next ?? '/lobby';

  const start = (event: React.FormEvent) => {
    event.preventDefault();
    if (!relayUrl || !cleaned || !customValid) return;
    saveProfile({ name: cleaned, customRelay: custom });
    dispatch(setName(cleaned));
    // Another relay than the room session's: start that session over
    if (connection && connection.url !== relayUrl) void party.disconnect();
    dispatch(setConnection({ url: relayUrl }));
    // keep ?channel= and friends for the next page
    navigate({ pathname: next, search: location.search });
  };

  return (
    <div className="container mx-auto flex h-full w-full items-center justify-center max-lg:px-4">
      <form
        onSubmit={start}
        className="flex flex-col items-center justify-center gap-4 py-4 *:max-w-sm [&>button]:min-w-sm"
      >
        <img
          width={200}
          height={288.44}
          className="mb-8 self-center"
          src="/moqtail.svg"
          alt="MOQtail Logo"
        />
        <h1 className="max-w-md! self-center text-center text-xl font-bold whitespace-nowrap md:text-3xl">
          Watch Party
          <br />
          with MOQ
        </h1>
        {apisAvailable && (
          <div className="flex w-full flex-col gap-1.5">
            <Label htmlFor="name">Your name</Label>
            <Input
              id="name"
              value={name}
              maxLength={NAME_MAX}
              autoComplete="nickname"
              placeholder="How others see you"
              required
              onChange={e => setNameInput(e.target.value)}
            />
          </div>
        )}
        <div
          className={cn('w-full', custom && customValid && 'pointer-events-none opacity-50')}
          aria-disabled={custom !== '' && customValid}
        >
          <RelaySelection onRelayChange={onRelayChange} hidden={!apisAvailable} />
        </div>
        {apisAvailable && (
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="w-full">
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-muted-foreground cursor-pointer"
              >
                Advanced
                <ChevronDown className={cn('transition-transform', advancedOpen && 'rotate-180')} />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-1.5 pt-2">
              <Label htmlFor="relay">MOQ relay address</Label>
              <Input
                id="relay"
                value={customRelay}
                autoCapitalize="off"
                spellCheck={false}
                placeholder="moqt://relay.example.com"
                aria-invalid={!customValid}
                onChange={e => setCustomRelay(e.target.value)}
              />
              <p
                className={cn(
                  'text-xs',
                  customValid ? 'text-muted-foreground' : 'text-destructive',
                )}
              >
                {customValid
                  ? 'Used instead of the list above. Leave empty to use the list.'
                  : 'Use a moqt:// or https:// address.'}
              </p>
            </CollapsibleContent>
          </Collapsible>
        )}
        {!apisAvailable && (
          <Alert variant="destructive">
            <MdWarning />
            <AlertTitle>This browser can't play MOQ</AlertTitle>
            <AlertDescription>
              Watch Party needs WebTransport and Media Source Extensions. Try a recent Chrome or
              Edge, or Safari 26.4 or later.
            </AlertDescription>
          </Alert>
        )}
        <Button
          type="submit"
          className="h-12 cursor-pointer"
          disabled={!relayUrl || !apisAvailable || !cleaned || !customValid}
        >
          <span className="font-bold">Let's Watch Together!</span>
        </Button>
        <span className="hidden font-mono text-[10px] text-neutral-600 tabular-nums select-none sm:block">
          {BUILD_COMMIT} · {BUILD_DATE}
        </span>
      </form>
    </div>
  );
}
