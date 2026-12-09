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
import { cleanName } from './ids';

/**
 * The messages on a member's `party` track: JSON, one object per group, each with `v: 1`.
 * Anything from the relay is someone else's input, so `decode` checks every field and drops what
 * doesn't fit. That isn't security (anyone can still send a valid fake); it keeps one broken or
 * outdated peer from breaking everyone else's page.
 */

export const PROTOCOL_VERSION = 1;

export type Role = 'leader' | 'follower';
export type RequestAction = 'play' | 'pause' | 'seek';

export interface MetaMsg {
  t: 'meta';
  name: string;
  role: Role;
  /** The leadership term this member knows of: it grows with each new leader. */
  term: number;
  /** Shared clock, ms. */
  joinedAt: number;
  standalone: boolean;
  cam: boolean;
  mic: boolean;
}

export interface StateMsg {
  t: 'state';
  seq: number;
  /** The sender's leadership term. */
  term: number;
  /** The channel's namespace, e.g. `moqtail/ch07_vod`. */
  content: string;
  playing: boolean;
  /** Media time, s. */
  position: number;
  /** Shared clock, ms, when `position` was read. */
  at: number;
  rate: number;
}

export interface RequestMsg {
  t: 'request';
  id: string;
  to: string;
  action: RequestAction;
  position?: number;
}

export interface HandoverMsg {
  t: 'handover';
  id: string;
  to: string;
  /** The term the new leader takes. */
  term: number;
}

export interface ChatMsg {
  t: 'chat';
  id: string;
  text: string;
  at: number;
}

export type PartyMsg = MetaMsg | StateMsg | RequestMsg | HandoverMsg | ChatMsg;

const CHAT_MAX = 500;
const ID_MAX = 64;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encode(msg: PartyMsg): Uint8Array {
  return encoder.encode(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
}

type Raw = Record<string, unknown>;

const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const term = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const bool = (v: unknown) => v === true;

function meta(r: Raw): MetaMsg | undefined {
  const name = typeof r.name === 'string' ? cleanName(r.name) : '';
  const joinedAt = num(r.joinedAt);
  if (!name || joinedAt === undefined) return undefined;
  if (r.role !== 'leader' && r.role !== 'follower') return undefined;
  return {
    t: 'meta',
    name,
    role: r.role,
    term: term(r.term),
    joinedAt,
    standalone: bool(r.standalone),
    cam: bool(r.cam),
    mic: bool(r.mic),
  };
}

function state(r: Raw): StateMsg | undefined {
  const seq = num(r.seq);
  const content = str(r.content, 256);
  const position = num(r.position);
  const at = num(r.at);
  const rate = num(r.rate) ?? 1;
  if (seq === undefined || !content || position === undefined || at === undefined) return undefined;
  if (typeof r.playing !== 'boolean' || position < 0 || rate <= 0 || rate > 16) return undefined;
  return { t: 'state', seq, term: term(r.term), content, playing: r.playing, position, at, rate };
}

function request(r: Raw): RequestMsg | undefined {
  const id = str(r.id, ID_MAX);
  const to = str(r.to, ID_MAX);
  const position = num(r.position);
  if (!id || !to) return undefined;
  if (r.action !== 'play' && r.action !== 'pause' && r.action !== 'seek') return undefined;
  if (r.action === 'seek' && (position === undefined || position < 0)) return undefined;
  return { t: 'request', id, to, action: r.action, ...(position !== undefined && { position }) };
}

function handover(r: Raw): HandoverMsg | undefined {
  const id = str(r.id, ID_MAX);
  const to = str(r.to, ID_MAX);
  return id && to ? { t: 'handover', id, to, term: term(r.term) } : undefined;
}

function chat(r: Raw): ChatMsg | undefined {
  const id = str(r.id, ID_MAX);
  const text = typeof r.text === 'string' ? r.text.trim().slice(0, CHAT_MAX) : '';
  const at = num(r.at);
  return id && text && at !== undefined ? { t: 'chat', id, text, at } : undefined;
}

/** A received payload as a message, or undefined when it isn't one we understand. */
export function decode(payload: Uint8Array): PartyMsg | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(decoder.decode(payload));
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Raw;
  if (r.v !== PROTOCOL_VERSION) return undefined;
  switch (r.t) {
    case 'meta':
      return meta(r);
    case 'state':
      return state(r);
    case 'request':
      return request(r);
    case 'handover':
      return handover(r);
    case 'chat':
      return chat(r);
    default:
      return undefined;
  }
}
