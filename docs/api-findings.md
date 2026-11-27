# MOQtail API findings

A log of every place where the `moqtail` library (npm, currently 0.17.0) was awkward, missing
something, or needed a workaround while building Watch Party as a static page. One entry per gap.

Entries 1–7 were known before the rewrite started; entries from 8 on were found while building.

---

### 1. Video.js skin isn't exported
- **Where:** `web/src/lib/videojs.ts`, `web/src/lib/videojs.css`
- **Problem:** `<moqtail-video>` is exported, but the Video.js v10 integration around it (`<moqtail-player>`, `<moqtail-skin>` with the Live button and the hidden time slider for unseekable live) only lives in `moqtail/moqtail` at `apps/client-js/src/lib/`. Every app that wants the same look has to copy it.
- **Workaround:** Copied both files into this repo.
- **Proposal:** Export it as an opt-in entry point, e.g. `import 'moqtail/player/videojs'` (with `@videojs/html` as an optional peer dependency) that defines `moqtail-player`, `moqtail-skin` and a Video.js-aware `moqtail-video`.
- **Severity:** annoying

### 2. No simple data-track publish helper
- **Where:** Phase 2 `party` track (planned; snippet in `CLAUDE.md`)
- **Problem:** Publishing a datagram data track takes `addOrUpdateTrack`, then `trackSources.get(...).trackAlias!`, then `publish`, then `createDatagramSender`, then `MoqtObject.newWithPayload` with 7 positional arguments, plus a dummy `ReadableStream` to back the PUBLISH. DOGtail, `apps/meet` and this repo all write it by hand.
- **Workaround:** Will copy DOGtail's `openTrack()`.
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
- **Where:** Phase 2 lobby and room discovery (planned)
- **Problem:** If either call throws, the library tears down the whole client instead of failing just that request.
- **Workaround:** Will wrap both calls and treat a throw as a lost connection.
- **Proposal:** Reject only that request (`RequestError`), keep the session.
- **Severity:** annoying

### 6. Late joiners don't get the last `state` unless it's repeated
- **Where:** Phase 3 sync (planned)
- **Problem:** A follower who joins mid-session sees nothing until the leader's next `state`. Untested: whether a joining FETCH works on relay-pushed (`peerpublish`) tracks.
- **Workaround:** The leader repeats `state` every 250 ms.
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
