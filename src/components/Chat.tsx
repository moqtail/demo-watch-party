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
import { useEffect, useRef, useState } from 'react';
import { Send, Smile } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CHAT_MAX, party } from '@/lib/party/session';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store';

/** The old app's emojis. */
const QUICK = ['👍', '⚡️', '😀', '😂', '✅', '🎉'];
const CATEGORIES: Record<string, string[]> = {
  Faces: ['😀', '😂', '😍', '😊', '😉', '😎', '🤔', '😮', '😢', '😭', '😡', '🤯', '🙄', '😴'],
  Gestures: ['👍', '👎', '👏', '🙌', '👋', '✌️', '🤞', '🤝', '🙏', '💪', '👌', '🤟', '✊', '👊'],
  Symbols: ['⚡️', '💯', '⭐', '✅', '⏳'],
  Objects: ['🎉', '🎊', '🎈', '🎁', '🎂', '🎵', '🏆', '🎯'],
};

/** Short messages of emojis only are shown big, as in the old app. */
const EMOJI_ONLY = /^[\p{Emoji_Presentation}\p{Extended_Pictographic}️‍\s]+$/u;
const isEmojiOnly = (text: string) => EMOJI_ONLY.test(text) && [...text.trim()].length <= 10;

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

/** The room's chat: messages since we joined, quick emojis, a picker and the input. */
export default function Chat() {
  const messages = useAppSelector(s => s.room.chat);
  const myId = useAppSelector(s => s.room.current?.me?.id);
  const [text, setText] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow new messages, unless the reader scrolled up
  const pinned = useRef(true);
  useEffect(() => {
    const list = listRef.current;
    if (list && pinned.current) list.scrollTop = list.scrollHeight;
  }, [messages]);

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    party.sendChat(text);
    setText('');
    pinned.current = true;
  };
  const addEmoji = (emoji: string) => {
    setText(t => (t + emoji).slice(0, CHAT_MAX));
    inputRef.current?.focus();
  };

  return (
    // No min-h-0: the section never shrinks below its input and a few lines of messages
    <section className="flex flex-1 flex-col border-t">
      <h3 className="px-4 pt-3 pb-1 text-sm font-semibold">Chat</h3>
      <ol
        ref={listRef}
        className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-4 py-2"
        aria-live="polite"
        onScroll={e => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {messages.length === 0 && (
          <li className="text-muted-foreground m-auto text-center text-xs">
            No messages yet. Say hello! 👋
          </li>
        )}
        {messages.map(m => {
          const mine = m.from === myId;
          return (
            <li key={m.id} className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
              <span className="text-muted-foreground text-[11px]">
                {mine ? 'You' : m.name} · {time.format(m.at)}
              </span>
              <span
                className={cn(
                  'max-w-[85%] rounded-lg px-2.5 py-1 text-sm break-words whitespace-pre-wrap',
                  isEmojiOnly(m.text)
                    ? 'px-0 text-3xl leading-tight'
                    : mine
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted',
                )}
              >
                {m.text}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-col gap-2 border-t p-3">
        <div className="flex items-center gap-1">
          {QUICK.map(emoji => (
            <Button
              key={emoji}
              variant="ghost"
              size="icon-xs"
              className="cursor-pointer text-base"
              aria-label={`Add ${emoji}`}
              onClick={() => addEmoji(emoji)}
            >
              {emoji}
            </Button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={send}>
          <div className="relative flex-1">
            <Input
              ref={inputRef}
              value={text}
              maxLength={CHAT_MAX}
              placeholder="Type a message…"
              aria-label="Chat message"
              className="pr-9"
              onChange={e => setText(e.target.value)}
            />
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 cursor-pointer"
                  aria-label="Choose an emoji"
                >
                  <Smile className="size-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-2">
                {Object.entries(CATEGORIES).map(([category, emojis]) => (
                  <div key={category} className="mb-1">
                    <p className="text-muted-foreground px-1 text-[11px]">{category}</p>
                    <div className="grid grid-cols-8">
                      {emojis.map(emoji => (
                        <Button
                          key={emoji}
                          variant="ghost"
                          size="icon-sm"
                          className="cursor-pointer text-lg"
                          aria-label={`Add ${emoji}`}
                          onClick={() => {
                            addEmoji(emoji);
                            setPickerOpen(false);
                          }}
                        >
                          {emoji}
                        </Button>
                      ))}
                    </div>
                  </div>
                ))}
              </PopoverContent>
            </Popover>
          </div>
          <Button
            type="submit"
            size="icon"
            className="cursor-pointer"
            aria-label="Send"
            disabled={!text.trim()}
          >
            <Send className="size-4" />
          </Button>
        </form>
      </div>
    </section>
  );
}
