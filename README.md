# Watch Party: Co-Viewing with Dual-Mode MOQ Transport

This project uses the MOQT protocol to enable **synchronized (time-aligned) watch parties** across distributed users, enabling both **video-on-demand (VoD) and live playback** with integrated video conferencing.

This branch rewrites the demo as **one static web page** (`web/`): no app server, no publisher, no Docker. Rooms, presence, chat, playback sync and webcams will all go through a MOQT relay using the [`moqtail`](https://www.npmjs.com/package/moqtail) library. The previous implementation (WebSocket server, Rust publishers, Docker Compose) is on `main`.

**Status:** the player (relay selection, live and VOD channels from the relay, channel switching, settings) and rooms are done: a lobby that finds rooms through the relay, joining as leader or follower, a live participants list, automatic leader hand-off when the leader leaves, and followers switching to the leader's channel. Playback sync, chat and webcams come next. The online demo below still runs the previous implementation.

---
## Online Demo
Available at [https://watch-party.moqtail.dev](https://watch-party.moqtail.dev)

## Research Papers
* [Scaling The Cheer: Co-Viewing with Dual-Mode MOQ Transport](https://dl.acm.org/doi/10.1145/3793853.3798198)
* [MOQ-n-Roll: Live Sports Watch Parties](https://dl.acm.org/doi/10.1145/3789239.3793290)

## Run Locally

Needs Node.js 20.19+ and a browser with WebTransport and Media Source Extensions (recent Chrome or Edge, Safari 26.4+). Content comes from the public relay `moqt://relay.moqtail.dev`, so no certificates or local services are needed.

```bash
cd web
corepack enable        # or prefix the commands below with `corepack`
pnpm install
pnpm dev               # http://localhost:5173
pnpm build && pnpm preview   # production build on http://localhost:4173
```

Enter a name, pick a relay (or type one under **Advanced**) and continue to the lobby. Start a room or join one; open a second browser window to be the second person. A room's invite link is `#/room/<name>`.

URL parameters (after `#/`, `#/watch` or `#/room/<name>`): `?relay=<moqt url>` picks another relay, `?channel=<id>` (`ch00` … `ch07`, `ch07_vod`) picks the starting channel.

## API findings

Where the `moqtail` API was missing something or needed a workaround is logged in [docs/api-findings.md](docs/api-findings.md).
