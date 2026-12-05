# Upgrade Watch Party to the next moqtail release

## Context

Watch Party (`web/`) runs on `moqtail` 0.17.0. Building it turned up API gaps, listed in
`docs/api-findings.md`. These moqtail commits on `main` close nine of them. They ship in the first
release after 0.17.0, 0.18.0 if it stays a minor release. Until then, use the `api-improvements`
branch from git (step 0).

| Finding | Commit     | Subject                                                                   |
| ------- | ---------- | ------------------------------------------------------------------------- |
| #13     | `9e5e2d3a` | fix(relay): don't list namespaces of ended sessions to new subscribers    |
| #12     | `cc924907` | fix(moqtail): don't log a stream we stopped reading as an error           |
| #5      | `fd841c85` | fix(moqtail): fail only the request when its stream closes unanswered     |
| #2      | `5e23cec6` | feat(moqtail): add client.openDataTrack for message tracks                |
| #8      | `836d0851` | fix(moqtail): read crossOrigin on moqtail-video as a string               |
| #11     | `1eb48b37` | feat(moqtail): add activeVideoRendition to moqtail-video                  |
| #3      | `06264bef` | feat(moqtail): let the player use a client the app opened                 |
| #10     | `1c205ab8` | feat(moqtail): change the live target latency while playing               |
| #9      | `9d4aca58` | feat(moqtail): let moqtail-video listen to its player across loads        |

Those findings are already gone from `docs/api-findings.md`. #7 (the playhead's wallclock time)
was not done, so it is still there.

## Ground rules

- Load the `ponytail:ponytail` and `lean-comments` skills.
- Follow the repo's `CLAUDE.md` where it matches `web/`. Its directory map still describes the old
  `apps/` layout, so trust the code over it.
- CODE QUALITY IS MORE IMPORTANT THAN CODE BREVITY, PONYTAIL SKILL IS GOING TO FORCE IT INTO NOT REINVENTING THE WHEEL ANYWAY.
- Each step below deletes a workaround. When a comment points at a finding ("finding #5"), delete or
  rewrite it with the code it explains.
- Check every API against the installed package's typings, not against this plan.

## Steps

### 0. Bump the package and move to plain messages

Until the release is on npm, take `moqtail` from the `api-improvements` branch of its git
repository. pnpm installs a package from a subdirectory of a git repository, so in
`web/package.json` set:

```json
"moqtail": "github:moqtail/moqtail#api-improvements&path:/libs/moqtail-ts"
```

Then run `pnpm install`. Once the release is on npm, switch back to its version range.

The same release turns control messages into plain data (`.changeset/model-plain-messages.md` in
moqtail):

- `RequestError` is an interface now. Check for it with `isRequestError(x)`, not
  `x instanceof RequestError`.
- `reasonPhrase` is a string, so `reasonPhrase?.phrase` becomes `reasonPhrase`.

This affects `web/src/lib/party/session.ts` (the `subscribeTracks` and `publishNamespace` checks)
and `web/src/lib/party/net.ts`. Fix these before anything else, or the build fails.

### 1. #2: `client.openDataTrack`

- Replace `openDataTrack` in `web/src/lib/party/net.ts` with
  `client.openDataTrack(FullTrackName.tryNew(ns, PARTY_TRACK), { datagrams: true, priority })`. The
  priority is 0, as the current helper uses.
- The result is a `DataTrack` (from `moqtail/client`) or a `RequestError`. Throw on the error, as
  `join` does today.
- Use `send(payload)` and `close()` as before.
- Delete the local `DataTrack` interface and the helper's imports that are no longer used.

### 2. #5: a closed request no longer takes the session down

- In `session.ts`, the lobby's `subscribeTracks` no longer ends the session when the relay closes
  the request without answering. It rejects with `RequestClosedError` (from `moqtail/model`), and
  the session stays up.
- Catch that error where the lobby subscribes. Retry it or report the lobby as unavailable, rather
  than showing Connection lost.
- Drop the "A throw here disconnects the whole client (finding #5)" comment.

### 3. #8: delete the `crossOrigin` override

`MOQtailVideoElement` reflects `crossorigin` as a string. Delete the `crossOrigin` accessor and its
comment from the `MOQtailVideo` subclass in `web/src/lib/videojs.ts`. Then check that Video.js no
longer logs `[vjs-store] TypeError: e.toLowerCase is not a function` on page load.

### 4. #11: `video.activeVideoRendition`

In `web/src/components/PlayerArea.tsx`, `activeRendition()` reads `video.activeVideoRendition`.
That replaces the loop and the `(r as { active?: boolean }).active` cast. Keep the `activechange`
listener: it is what announces a change.

### 5. #9: `video.on` / `video.off`

In `PlayerArea.tsx`:

- Register `statechange`, `error` and `reconnecting` once, with `video.on(...)`, in the
  element-level effect. Remove them with `video.off(...)` in its cleanup.
- Delete `detachRef`, the per-load listener set and the `current()` (`video.player === player`)
  guard. A replaced player's events never reach these listeners.
- `load()` keeps setting `config` and `src`, and the initial `setPlayerStatus({ state: player.state })`.

### 6. #10: change the target latency without a reload

In the target latency effect of `PlayerArea.tsx`:

- Set `targetLatency` on `video.player?.bufferController` when it exists. Assign it with an `if`,
  not `&&`.
- Keep updating `video.config` so the next load uses it.
- Drop the reload of live streams.

The catalog's own target, if it sets one, still wins.

### 7. #3: one session per tab

When the party session's client (`session.ts`) is connected to the same relay as the player, pass it
to the player with `video.config = { client, plugins: [...] }`.

- The client must be past `init()`.
- The player then never disconnects or reconnects it. The party session already watches that
  client's `sessionterminated`: when it fires, reconnect the party client, then load the player
  with a new `config` that passes the new client.
- Plugin SETUP parameters aren't sent on that client. Check that `liveBuffer()` and `abr()` need
  none. If a plugin does, open the session's client with its parameters.
- With no party session, or a different relay, leave `client` unset so the player opens its own.
- A new party client means a new `config`, then `video.load()`.

### 8. #12 and #13: nothing to change in code

- #12: switching channels no longer logs `[MOQtail][data_stream] RecvStream closed with incomplete data` as an error.
- #13 is a relay fix. Once `relay.moqtail.dev` runs a relay with it, a new SUBSCRIBE_NAMESPACE no
  longer lists rooms whose sessions ended. The lobby counts live `party` tracks and doesn't depend
  on that. Note in `docs/api-findings.md` whether it was confirmed.

## Verification

- `pnpm build` in `web/`. `tsc -b` catches the plain-message changes.
- Two tabs on `relay.moqtail.dev`:
  - Open the lobby, join a room in both tabs, and chat. Then leave and rejoin.
  - Switch channels a few times. The console has no data stream error, and the status line shows the
    playing rendition.
  - Change the target latency in Settings → Player while live. Playback does not restart.
  - In the network panel, see one WebTransport session per tab when the player shares the party
    client (#3).
- Stop the relay connection, for example by going offline, and check that Connection lost shows once.
