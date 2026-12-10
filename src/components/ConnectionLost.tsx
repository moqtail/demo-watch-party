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
import { useNavigate } from 'react-router';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { party } from '@/lib/party/session';
import { useAppDispatch, useAppSelector } from '@/store';
import { resetConnection } from '@/store/playerSlice';
import { resetRoom } from '@/store/roomSlice';

/**
 * ABR's ReloadPrompt: shown on a player error, a connection the player couldn't get back, or a
 * room session that ended.
 */
export default function ConnectionLost() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const open = useAppSelector(s => s.player.connectionLost);

  return (
    <AlertDialog open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Uh oh! We lost the connection</AlertDialogTitle>
          <AlertDialogDescription>Check the console logs for more details.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction
            className="cursor-pointer"
            onClick={() => {
              void party.disconnect();
              dispatch(resetConnection());
              dispatch(resetRoom());
              navigate('/');
            }}
          >
            Restart
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
