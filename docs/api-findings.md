# MOQtail API findings

A log of every place where the `moqtail` library (npm, currently 0.17.0) was awkward, missing
something, or needed a workaround while building Watch Party as a static page. One entry per gap.

Entries 1–7 were known before the rewrite started; 8–12 were found in Phase 1 (player) and 13–18 in Phase 2 (lobby and rooms). Some are relay behaviour rather than library API; those say so.

---

### 1. Video.js skin isn't exported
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

### 3. The player can't use an existing `MOQtailClient`
- **Where:** `web/src/components/PlayerArea.tsx` (now), room client (Phase 2)
- **Problem:** `MOQtailPlayerOptions.client` only takes `setupOptions`, `transportOptions` and `reconnectAttempts`; the player always opens its own session. A tab in a room therefore needs two WebTransport sessions to the same relay: one for the player, one for rooms/presence/chat.
- **Workaround:** Accept two sessions for now.
- **Proposal:** `new MOQtailPlayer({ client: existingClient })`, or `video.config = { client: { instance } }`, with the player not closing a client it didn't open.
- **Severity:** annoying

### 4. No hook for VOD sync
- **Where:** Phase 3 follower drift correction (planned)
- **Problem:** The buffer-controller plugin slot is only attached for live streams, so there is no plugin point for "hold this media time" on VOD.
- **Workaround:** Will run the 3-zone sync in app code against the element (`currentTime`, `playbackRate`).
- **Proposal:** Attach the buffer controller for on-demand too, or offer a `syncTo({ position, at, rate })` plugin.
- **Severity:** annoying

### 5. `subscribeNamespace` and `subscribeTracks` failures disconnect the whole client
- **Where:** `web/src/lib/party/session.ts` (the session's `subscribeTracks`)
- **Problem:** If either call throws, the library tears down the whole client instead of failing just that request. `trackStatus` does the same (#15).
- **Workaround:** The call is wrapped; a throw shows the Connection lost dialog, since the session is gone by then.
- **Proposal:** Reject only that request (`RequestError`), keep the session.
- **Severity:** annoying

### 6. Late joiners don't get the last `state` unless it's repeated
- **Where:** `web/src/lib/party/session.ts` (leader `state`, member `meta`)
- **Problem:** A follower who joins mid-session sees nothing until the leader's next `state`, and the join card can't tell who leads until the next `meta`. Untested: whether a joining FETCH works on relay-pushed (`peerpublish`) tracks.
- **Workaround:** The leader repeats `state` every 250 ms and everyone repeats `meta` every 2 s; the join card listens for 2.5 s before offering a role.
- **Proposal:** Document (or support) joining FETCH on tracks received through SUBSCRIBE_TRACKS.
- **Severity:** nice-to-have

### 7. The wallclock time of the current playback position isn't exposed
- **Where:** Phase 3 live sync, Phase 5 metrics (planned)
- **Problem:** `liveBuffer` knows the wallclock time of the playhead but keeps it internal.
- **Workaround:** None yet; live has no sync on purpose.
- **Proposal:** `video.getStartDate()` (as `HTMLMediaElement` does for HLS) or `player.wallclockAt(mediaTime)`.
- **Severity:** nice-to-have

### 8. `<moqtail-video>.crossOrigin` is a boolean, and Video.js throws on it
- **Where:** `web/src/lib/videojs.ts` (`MOQtailVideo` subclass)
- **Problem:** `custom-media-element` (which `MOQtailVideoElement` extends) treats `crossorigin` as a boolean attribute, so `video.crossOrigin` returns `false` instead of `null`. Video.js's text-track feature calls `crossOrigin.toLowerCase()` when it attaches and logs `[vjs-store] TypeError: e.toLowerCase is not a function` on every page load. `apps/client-js` should hit this too.
- **Workaround:** Override the `crossOrigin` accessor in our subclass to reflect the attribute as a string (`null` when absent).
- **Proposal:** Override `crossOrigin` in `MOQtailVideoElement` (and/or fix it upstream in `custom-media-element`).
- **Severity:** annoying

### 9. No element event when `<moqtail-video>` replaces its player, and no DOM state events
- **Where:** `web/src/components/PlayerArea.tsx`
- **Problem:** Every `load()` (or `src` change) destroys the player and builds a new one, but the element doesn't announce it. The app has to know that `load()` builds the player synchronously, grab `video.player` right after setting `src`, subscribe to its `statechange`/`error`/`reconnecting`, and guard each handler with `video.player === player`, because a replaced player keeps emitting while it tears down. The player's state (`connecting`, `reconnecting`, …) is not mirrored as DOM events on the element, so React code can't just listen to the element.
- **Workaround:** One listener set per player, detached on the next load, with the `video.player === player` guard.
- **Proposal:** A `playerchange` event on the element, and/or re-dispatch `statechange` and `reconnecting` as DOM events from the current player only.
- **Severity:** nice-to-have

### 10. Changing the live target latency needs a reload
- **Where:** `web/src/components/PlayerArea.tsx`, Settings → Player
- **Problem:** `video.config` is only read on load ("Changing it doesn't restart playback", but it doesn't apply either), and `liveBuffer` has no runtime setter. Changing the target latency means restarting the stream.
- **Workaround:** Reload only when the current stream is live; on VOD, the new value is used on the next live channel.
- **Proposal:** `player.bufferController?.setTargetLatency(s)`, or make `liveBuffer` read its config live.
- **Severity:** nice-to-have

### 11. The active rendition isn't in the typings
- **Where:** `web/src/components/PlayerArea.tsx` (`activeRendition`)
- **Problem:** The element sets an `active` flag on media-tracks' `VideoRendition` objects (and dispatches `activechange` on `videoRenditions`), but neither is in the types: `selected` means "allowed for ABR", not "playing". Reading what's playing needs a cast.
- **Workaround:** `(rendition as { active?: boolean }).active`.
- **Proposal:** Export a `MOQtailVideoRendition` type with `active`, or an `activeVideoRendition` getter on the element.
- **Severity:** nice-to-have

### 12. Normal teardown logs at error level
- **Where:** switching channels (any `load()` while playing)
- **Problem:** Destroying a playing player logs `[MOQtail][data_stream] RecvStream closed with incomplete data remaining=…` as `console.error`. It's expected during teardown, but it looks like a failure in the console.
- **Workaround:** None (noise only).
- **Proposal:** Log it at debug level when the stream was cancelled by our own `destroy()`.
- **Severity:** nice-to-have

### 13. The relay keeps listing namespaces of sessions that ended (relay)
- **Where:** `web/src/routes/Lobby.tsx`, `web/src/lib/party/session.ts` (the lobby's room list)
- **Problem:** When a publisher's session closes, current SUBSCRIBE_NAMESPACE subscribers get NAMESPACE_DONE within about 1 s, but a **new** subscriber is still sent NAMESPACE for it, minutes later (tested on `relay.moqtail.dev`: every test room of the session was still listed). The tracks themselves are cleaned up: SUBSCRIBE_TRACKS sends no PUBLISH for them. So a lobby built on namespaces shows ghost rooms and headcounts that never go away.
- **Workaround:** The lobby first counted namespaces, and testers saw rooms with their old headcount after everyone had left. It now counts live `party` tracks instead: one SUBSCRIBE_TRACKS on `moqtail/watch-party` for the whole session, shared with the room. The cost is that every lobby visitor receives every room's `party` datagrams (small; see #17 for webcams).
- **Proposal:** Relay: drop a session's namespaces from its index when the session ends, as it already does for tracks.
- **Severity:** annoying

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

### 18. Every received datagram is queued in a stream that nothing reads
- **Where:** `web/src/lib/party/net.ts` (`drainDatagrams`)
- **Problem:** With `enableDatagrams`, the client hands each datagram to the `subscribeToTrackDatagrams` handler for its alias **and** enqueues it on `client.receivedDatagramObjects`. A page that only uses the handlers never reads that stream, so every datagram the session ever received stays in memory. Cancelling the stream calls `stopDatagrams()`, which stops datagrams altogether.
- **Workaround:** Pipe `receivedDatagramObjects` into an empty `WritableStream` right after `init()`.
- **Proposal:** Only fill `receivedDatagramObjects` once someone reads it (create it lazily), or drop datagrams that a track handler took.
- **Severity:** annoying (a slow leak in every long-running page)
