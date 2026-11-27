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
import { useCallback, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { MdWarning } from 'react-icons/md';
import RelaySelection from '@/components/RelaySelection';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { apisAvailable as checkApis } from '@/lib/browser';
import type { Relay } from '@/lib/relays';
import { useAppDispatch } from '@/store';
import { setConnection } from '@/store/playerSlice';

const BUILD_COMMIT = import.meta.env.VITE_BUILD_COMMIT ?? 'dev';
const BUILD_DATE = import.meta.env.VITE_BUILD_DATE ?? 'local';

export default function Entry() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [relay, setRelay] = useState<Relay>();
  const [apisAvailable] = useState(checkApis);
  const onRelayChange = useCallback((r: Relay | undefined) => setRelay(r), []);

  const start = () => {
    if (!relay) return;
    dispatch(setConnection({ url: relay.url }));
    // keep ?channel= and friends for the Watch page
    navigate({ pathname: '/watch', search: location.search });
  };

  return (
    <div className="container mx-auto flex h-full w-full items-center justify-center max-lg:px-4">
      <div className="flex flex-col items-center justify-center gap-4 py-4 *:max-w-sm [&>button]:min-w-sm">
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
        <RelaySelection onRelayChange={onRelayChange} hidden={!apisAvailable} />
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
        <Button className="h-12 cursor-pointer" disabled={!relay || !apisAvailable} onClick={start}>
          <span className="font-bold">Let's Watch Together!</span>
        </Button>
        <span className="hidden font-mono text-[10px] text-neutral-600 tabular-nums select-none sm:block">
          {BUILD_COMMIT} · {BUILD_DATE}
        </span>
      </div>
    </div>
  );
}
