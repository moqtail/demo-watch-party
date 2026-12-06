# MOQtail API findings

A log of every place where the `moqtail` library (npm, currently 0.17.0) was awkward, missing
something, or needed a workaround while building Watch Party as a static page. One entry per gap.

Entries 1–7 were known before the rewrite started; 8–12 were found in Phase 1 (player) and 13–18 in Phase 2 (lobby and rooms). Some are relay behaviour rather than library API; those say so.

---

### 1. Video.js skin isn't exported (wontfix)
- **Where:** `web/src/lib/videojs.ts`, `web/src/lib/videojs.css`
- **Problem:** `<moqtail-video>` is exported, but the Video.js v10 integration around it (`<moqtail-player>`, `<moqtail-skin>` with the Live button and the hidden time slider for unseekable live) only lives in `moqtail/moqtail` at `apps/client-js/src/lib/`. Every app that wants the same look has to copy it.
- **Workaround:** Copied both files into this repo.
- **Proposal:** Export it as an opt-in entry point, e.g. `import 'moqtail/player/videojs'` (with `@videojs/html` as an optional peer dependency) that defines `moqtail-player`, `moqtail-skin` and a Video.js-aware `moqtail-video`.
- **Severity:** annoying

### 2. No simple data-track publish helper
- **Where:** `web/src/lib/party/net.ts` (`openDataTrack`), used for each member's `party` track
- **Problem:** Publishing a datagram data track takes `addOrUpdateTrack`, then `trackSources.get(...).trackAlias!`, then `publish`, then `createDatagramSender`, then `MoqtObject.newWithPayload` with 7 positional arguments, plus a dummy `ReadableStream` to back the PUBLISH. Ending it takes `publishDone(requestId)` and `removeTrack(track)`. DOGtail, `apps/meet` and this repo all write it by hand.
- **Workaround:** `openDataTrack()`, DOGtail's `openTrack()` plus a `close()` that ends the track; the group number increments on each `send`.
- **Proposal:** `const track = await client.openDataTrack(ns, name, { priority, datagrams: true }); track.send(payload) // group auto-increments`
- **Severity:** annoying

### 4. No hook for VOD sync (wontfix)
- **Where:** Phase 3 follower drift correction (planned)
- **Problem:** The buffer-controller plugin slot is only attached for live streams, so there is no plugin point for "hold this media time" on VOD.
- **Workaround:** Will run the 3-zone sync in app code against the element (`currentTime`, `playbackRate`).
- **Proposal:** Attach the buffer controller for on-demand too, or offer a `syncTo({ position, at, rate })` plugin.
- **Severity:** annoying

### 6. Late joiners don't get the last `state` unless it's repeated (wontfix)
- **Where:** `web/src/lib/party/session.ts` (leader `state`, member `meta`)
- **Problem:** A follower who joins mid-session sees nothing until the leader's next `state`, and the join card can't tell who leads until the next `meta`. Untested: whether a joining FETCH works on relay-pushed (`peerpublish`) tracks.
- **Workaround:** The leader repeats `state` every 250 ms and everyone repeats `meta` every 2 s; the join card listens for 2.5 s before offering a role.
- **Proposal:** Document (or support) joining FETCH on tracks received through SUBSCRIBE_TRACKS.
- **Severity:** nice-to-have

### 7. The wallclock time of the current playback position isn't exposed (wontfix)
- **Where:** Phase 3 live sync, Phase 5 metrics (planned)
- **Problem:** `liveBuffer` knows the wallclock time of the playhead but keeps it internal.
- **Workaround:** None yet; live has no sync on purpose.
- **Proposal:** `video.getStartDate()` (as `HTMLMediaElement` does for HLS) or `player.wallclockAt(mediaTime)`.
- **Severity:** nice-to-have

### 14. Republishing a track name in the same session delivers no datagrams
- **Where:** `web/src/lib/party/session.ts` (`join`: a new user id on every join)
- **Problem:** Publish `room/aaaaaaaa` + `party`, end it (`publishDone`, `removeTrack`, `unpublishNamespace`), then publish the same namespace and track again on the same session: subscribers get the new PUBLISH (new alias) but none of its datagrams. Publishing under a new namespace on the same session works. Not yet clear whether the client (alias reuse in `createDatagramSender`) or the relay is at fault.
- **Workaround:** Every join gets a new random user id, so Leave and rejoin never reuse a track name.
- **Proposal:** Allow a full track name to be published again after `publishDone`, or document that it can't be.
- **Severity:** annoying

### 15. `trackStatus` disconnects the client on this relay
- **Where:** tried for the lobby (to tell live members from #13's ghosts); not used
- **Problem:** The relay closes the TRACK_STATUS request stream without answering, and the client turns that into `InternalError: Request stream closed before answering request` and **disconnects the whole session** (as #5). So there is no cheap way to ask "is this track live?".
- **Workaround:** Not used.
- **Proposal:** Relay: answer TRACK_STATUS. Client: reject only that request.
- **Severity:** annoying

### 16. SUBSCRIBE_NAMESPACE echoes your own namespace, SUBSCRIBE_TRACKS doesn't echo your tracks
- **Where:** `web/src/lib/party/session.ts` (first lobby version)
- **Problem:** A session that publishes `room/<me>` and subscribes to the namespace prefix gets `peernamespace` for its own namespace, while SUBSCRIBE_TRACKS on the same prefix never pushes its own tracks back. Each needs different self-handling.
- **Workaround:** The lobby counted every namespace (we're never in the lobby while in a room). Now that it uses tracks only (#13), nothing needs handling, but the room still ignores our own user id in case the relay starts echoing tracks.
- **Proposal:** Document the rule, or make both consistent (an option to exclude your own).
- **Severity:** nice-to-have

### 17. SUBSCRIBE_TRACKS can't filter by track name
- **Where:** `web/src/lib/party/session.ts` (lobby), webcam/mic tracks (Phase 4)
- **Problem:** Subscribing to a prefix's tracks pushes every track under it. The lobby subscribes to all tracks under `moqtail/watch-party` to count live members (#13), so once Phase 4 adds webcam and mic tracks under the same namespaces, every lobby visitor would be sent every room's video and audio.
- **Workaround:** Ignore non-`party` tracks for now. Phase 4 has to publish media under a separate prefix (for example `moqtail/watch-party-media/<room>/<userId>`) that only the room subscribes to.
- **Proposal:** A track-name filter on SUBSCRIBE_TRACKS (`subscribeTracks(prefix, { tracks: ['party'] })`), or forward=0 until the subscriber asks for a track.
- **Severity:** annoying

### 18. Every received datagram is queued in a stream that nothing reads (wontfix)
- **Where:** `web/src/lib/party/net.ts` (`drainDatagrams`)
- **Problem:** With `enableDatagrams`, the client hands each datagram to the `subscribeToTrackDatagrams` handler for its alias **and** enqueues it on `client.receivedDatagramObjects`. A page that only uses the handlers never reads that stream, so every datagram the session ever received stays in memory. Cancelling the stream calls `stopDatagrams()`, which stops datagrams altogether.
- **Workaround:** Pipe `receivedDatagramObjects` into an empty `WritableStream` right after `init()`.
- **Proposal:** Only fill `receivedDatagramObjects` once someone reads it (create it lazily), or drop datagrams that a track handler took.
- **Severity:** annoying (a slow leak in every long-running page)
