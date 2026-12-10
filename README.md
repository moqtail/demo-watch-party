# Watch Party: Co-Viewing with Dual-Mode MOQ Transport

This project uses the MOQT protocol to enable **synchronized (time-aligned) watch parties** across distributed users, enabling both **video-on-demand (VoD) and live playback** with integrated video conferencing.

This branch rewrites the demo as **one static web page**: no app server, no publisher, no Docker. Rooms, presence, chat, playback sync and webcams will all go through a MOQT relay using the [`moqtail`](https://www.npmjs.com/package/moqtail) library. The previous implementation (WebSocket server, Rust publishers, Docker Compose) is on `main`.

**Status:** the player, rooms, playback sync, chat, webcams and research mode are done:

- a lobby that finds rooms through the relay, and joining as leader or follower;
- followers held to the leader's playback on VOD (3-zone drift correction), live for everyone at the live edge with no pause;
- requests (a follower's play, pause or seek goes to the leader to accept), handing over leadership, Standalone Playback and Re-Sync;
- chat with emojis, and webcam and mic per participant;
- research mode: sync tuning, a downloadable sync-delta log and a metrics overlay.

Deployment comes next. The online demo below still runs the previous implementation.

---
## Online Demo
Available at [https://watch-party.moqtail.dev](https://watch-party.moqtail.dev)

## Research Papers
* [Scaling The Cheer: Co-Viewing with Dual-Mode MOQ Transport](https://dl.acm.org/doi/10.1145/3793853.3798198)
* [MOQ-n-Roll: Live Sports Watch Parties](https://dl.acm.org/doi/10.1145/3789239.3793290)

## Run Locally

Needs Node.js 22+ (24 LTS recommended) and a browser with WebTransport and Media Source Extensions (recent Chrome or Edge, Safari 26.4+). Content comes from the public relay `moqt://relay.moqtail.dev`, so no certificates or local services are needed.

```bash
corepack enable        # or prefix the commands below with `corepack`
pnpm install
pnpm dev               # http://localhost:5173
pnpm build && pnpm preview   # production build on http://localhost:4173
```

Until moqtail 0.18.0 is on npm, `moqtail` and `@moqtail/plugin-abr` come from moqtail's `main` on GitHub (`pnpm-lock.yaml` pins the commit), and `pnpm install` builds them; that is why Node.js 22+ is needed, and why `pnpm-workspace.yaml` allows those two packages to run their build. Once 0.18.0 is released, `package.json` switches to it, `pnpm-workspace.yaml` goes, and so does this paragraph.

Enter a name, pick a relay (or type one under **Advanced**) and continue to the lobby. Start a room or join one; open a second browser window to be the second person. A room's invite link is `#/room/<name>`. Camera and Mic sit under the video; the chat and everyone's tiles are in the room panel.

URL parameters (after `#/`, `#/watch` or `#/room/<name>`): `?relay=<moqt url>` picks another relay, `?channel=<id>` (`ch00` … `ch07`, `ch07_vod`) picks the starting channel, `?research=1` (or `0`) turns research mode on (or off) and is remembered. Research mode is also a switch in Settings → Research.
