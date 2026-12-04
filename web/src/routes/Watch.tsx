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
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import ConnectionLost from '@/components/ConnectionLost';
import { CONTROL_BUTTON } from '@/components/controls';
import Stage from '@/components/Stage';
import { Button } from '@/components/ui/button';
import { relayOverride } from '@/lib/relays';
import { useAppDispatch, useAppSelector } from '@/store';
import { setConnection } from '@/store/playerSlice';

/** Watch alone: the player with a channel picker, outside any room. */
export default function Watch() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const connection = useAppSelector(s => s.player.connection);
  const channelId = useAppSelector(s => s.player.channelId);
  const [, setSearchParams] = useSearchParams();
  // A `?relay=` link can open this page directly
  const override = connection ? undefined : relayOverride();

  useEffect(() => {
    if (override) dispatch(setConnection({ url: override.url }));
  }, [override?.url, dispatch]);

  // Keep ?channel= current, so the address bar is a link to what's playing
  useEffect(() => {
    setSearchParams(
      params => {
        params.set('channel', channelId);
        return params;
      },
      { replace: true },
    );
  }, [channelId, setSearchParams]);

  if (!connection && !override)
    return <Navigate to={{ pathname: '/', search: location.search }} replace />;
  if (!connection) return null;

  return (
    <>
      <Stage
        leading={
          <Button
            variant="ghost"
            className={CONTROL_BUTTON}
            onClick={() => navigate({ pathname: '/lobby' })}
          >
            <ArrowLeft className="size-3.5" />
            <span>Lobby</span>
          </Button>
        }
      />
      <ConnectionLost />
    </>
  );
}
