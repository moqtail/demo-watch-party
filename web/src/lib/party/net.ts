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
import { LiveTrackSource, type MOQtailClient, type Track } from 'moqtail/client';
import {
  FullTrackName,
  Location,
  MoqtObject,
  ObjectForwardingPreference,
  RequestError,
  Tuple,
  type Publish,
} from 'moqtail/model';

/** One track this tab publishes: each `send` is a new group with one object, as a datagram. */
export interface DataTrack {
  send(payload: Uint8Array): void;
  /** Ends the track (PUBLISH_DONE) and forgets it. Safe to call twice. */
  close(): Promise<void>;
}

/**
 * Publishes a data track whose objects go as datagrams (DOGtail's `openTrack`). Datagrams, not
 * streams: Safari stops granting credit for server-opened streams after a few dozen (WebKit bug
 * 319818). They can be lost, so callers repeat what matters. The boilerplate here is finding #2 in
 * docs/api-findings.md.
 */
export async function openDataTrack(
  client: MOQtailClient,
  namespace: string,
  name: string,
  priority = 0,
): Promise<DataTrack> {
  const ftn = FullTrackName.tryNew(Tuple.fromUtf8Path(namespace), name);
  // Only backs the PUBLISH: the objects go out through the datagram sender below
  const track: Track = {
    fullTrackName: ftn,
    trackSource: { live: new LiveTrackSource(new ReadableStream<MoqtObject>()) },
    publisherPriority: priority,
  };
  client.addOrUpdateTrack(track);
  const alias = client.trackSources.get(ftn.toString())!.trackAlias!;
  const res = await client.publish(ftn, true, alias);
  if (res instanceof RequestError) {
    client.removeTrack(track);
    throw new Error(`relay rejected ${namespace}/${name}: ${res.reasonPhrase?.phrase}`);
  }
  const sender = client.createDatagramSender(alias);
  let group = 0n;
  let closed = false;

  return {
    send(payload) {
      if (closed) return;
      const obj = MoqtObject.newWithPayload(
        ftn,
        new Location(group++, 0n),
        priority,
        ObjectForwardingPreference.Datagram,
        null,
        null,
        payload,
      );
      sender.write(obj).catch(err => console.warn('[party] datagram not sent', err));
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await client.publishDone(res.requestId);
      } catch {
        // The session may already be gone; nothing left to end
      }
      client.removeTrack(track);
    },
  };
}

/**
 * Reads a relay-pushed track (`peerpublish`): its datagrams and anything that comes on streams.
 * Returns a function that stops reading.
 */
export function readPushedTrack(
  client: MOQtailClient,
  msg: Publish,
  stream: ReadableStream<MoqtObject>,
  onPayload: (payload: Uint8Array) => void,
): () => void {
  const onObject = (obj: MoqtObject) => {
    if (obj.payload) onPayload(obj.payload);
  };
  const stopDatagrams = client.subscribeToTrackDatagrams(msg.trackAlias, onObject);
  const reader = stream.getReader();
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      onObject(value);
    }
  })().catch(() => {
    // The track ended or the session closed
  });
  return () => {
    stopDatagrams();
    reader.cancel().catch(() => {});
  };
}

/**
 * Reads and drops `client.receivedDatagramObjects`. The client queues every datagram it receives
 * there as well as handing it to `subscribeToTrackDatagrams` handlers, so a page that never reads
 * it keeps every datagram in memory (finding #18). Cancelling it would stop datagrams altogether.
 */
export function drainDatagrams(client: MOQtailClient) {
  void client.receivedDatagramObjects.pipeTo(new WritableStream()).catch(() => {
    // The session closed
  });
}

/** The fields of a full track name's namespace, as strings. */
export function namespaceFields(msg: Publish): string[] {
  return msg.fullTrackName.namespace.fields.map(f => f.toUtf8());
}

export const trackName = (msg: Publish) => new TextDecoder().decode(msg.fullTrackName.name);
