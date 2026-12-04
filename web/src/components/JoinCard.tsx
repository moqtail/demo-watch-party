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
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { CgSpinner } from 'react-icons/cg';
import { Crown, Users, type LucideIcon } from 'lucide-react';
import { MdWarning } from 'react-icons/md';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cleanName, NAME_MAX } from '@/lib/party/ids';
import type { Role } from '@/lib/party/messages';
import { party } from '@/lib/party/session';
import { loadProfile, saveProfile } from '@/lib/profile';
import { cn } from '@/lib/utils';
import { useAppDispatch, useAppSelector } from '@/store';
import { setName } from '@/store/roomSlice';

function RoleOption({
  icon: Icon,
  title,
  text,
  selected,
  disabledReason,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  selected: boolean;
  disabledReason: string | null;
}) {
  return (
    <div
      role="radio"
      aria-checked={selected}
      aria-disabled={!selected}
      className={cn(
        'flex flex-1 flex-col gap-1 rounded-lg border p-3 text-left',
        selected ? 'border-primary bg-primary/5 ring-primary/30 ring-2' : 'opacity-50',
      )}
    >
      <span className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4" />
        {title}
      </span>
      <span className="text-muted-foreground text-xs">{disabledReason ?? text}</span>
    </div>
  );
}

/**
 * Before joining: listens to the room for a moment, then offers the one role the room allows.
 * Leader only when nobody leads, follower only when someone does (as the old app did).
 */
export default function JoinCard({ room }: { room: string }) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const current = useAppSelector(s => (s.room.current?.room === room ? s.room.current : null));
  const peers = useAppSelector(s => s.room.peers);
  const storedName = useAppSelector(s => s.room.name);
  const [name, setNameInput] = useState(storedName);

  const phase = current?.phase ?? 'probing';
  const members = Object.values(peers).sort((a, b) => a.joinedAt - b.joinedAt);
  const leader = members.find(m => m.role === 'leader');
  const role: Role = leader ? 'follower' : 'leader';
  const cleaned = cleanName(name);

  const join = (event: React.FormEvent) => {
    event.preventDefault();
    if (!cleaned || phase !== 'choosing') return;
    if (cleaned !== storedName) {
      dispatch(setName(cleaned));
      saveProfile({ ...loadProfile(), name: cleaned });
    }
    void party.join(role);
  };

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto px-4 py-8">
      <form
        onSubmit={join}
        className="bg-card flex w-full max-w-sm flex-col gap-5 rounded-xl border p-6 shadow-sm"
      >
        <div className="flex flex-col">
          <span className="text-muted-foreground text-xs">Joining room</span>
          <h1 className="truncate text-2xl font-bold">{room}</h1>
        </div>

        {phase === 'probing' ? (
          <div className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
            <CgSpinner className="size-5 animate-spin" />
            Checking who's here…
          </div>
        ) : (
          <>
            <div className="text-sm">
              {members.length === 0 ? (
                <span className="text-muted-foreground">Nobody's here yet: you'll lead.</span>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {members.map(m => (
                    <span
                      key={m.id}
                      className="bg-muted flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
                    >
                      {m.role === 'leader' && <Crown className="size-3" />}
                      {m.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-2" role="radiogroup" aria-label="Role">
              <RoleOption
                icon={Crown}
                title="Leader"
                text="Choose what everyone watches"
                selected={role === 'leader'}
                disabledReason={leader ? `${leader.name} is leading` : null}
              />
              <RoleOption
                icon={Users}
                title="Follower"
                text="Watch along with the leader"
                selected={role === 'follower'}
                disabledReason={leader ? null : 'Nobody to follow yet'}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="join-name">Your name</Label>
              <Input
                id="join-name"
                value={name}
                maxLength={NAME_MAX}
                autoComplete="nickname"
                required
                onChange={e => setNameInput(e.target.value)}
              />
            </div>
          </>
        )}

        {current?.error && (
          <Alert variant="destructive">
            <MdWarning />
            <AlertDescription>{current.error}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-2">
          <Button
            type="submit"
            className="h-11 cursor-pointer"
            disabled={phase !== 'choosing' || !cleaned}
          >
            {phase === 'joining' && <CgSpinner className="animate-spin" />}
            <span className="font-bold">
              {phase === 'joining' ? 'Joining…' : `Join as ${role}`}
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="cursor-pointer"
            onClick={() => navigate('/lobby')}
          >
            Back to the lobby
          </Button>
        </div>
      </form>
    </div>
  );
}
