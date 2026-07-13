# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with this codebase.

## Project Overview

WatchParty is a synchronized video-on-demand and video conferencing application using the MOQT (Media over QUIC Transport) protocol. It enables time-aligned video playback across distributed users with real-time webcam/microphone publishing.

## Technology Stack

- **Client**: TypeScript, React 19, Vite 7, Tailwind CSS 4, Socket.io-client
- **Server**: TypeScript, Node.js, WebSockets (ws)
- **Publisher (VOD)**: Rust (Tokio, mp4, moqtail ~0.11.1, wtransport)
- **Publisher (Live)**: Rust (moqtail-pub — ffmpeg TCP input, clap CLI)
- **Relay**: Rust-based MOQT relay (moqtail)
- **Infrastructure**: Docker Compose (dev + prod configs)

## Directory Structure

```
apps/
├── client/          # React frontend (port 15173)
│   ├── src/
│   │   ├── pages/       # Page components (App.tsx, Arch.tsx)
│   │   ├── components/  # Reusable UI (Chat, RoomControls, SyncStatusIndicator, VideoMetricsOverlay)
│   │   ├── hooks/       # Custom React hooks (useSyncPlayback, useWebcamPublisher)
│   │   ├── services/    # Business logic (SyncPlayService)
│   │   ├── workers/     # Web workers (decoderWorker, pcmPlayerProcessor)
│   │   ├── util/        # Utilities (promiseQueue)
│   │   ├── App.tsx      # Main app component
│   │   ├── moq-api.ts   # MOQT protocol API
│   │   └── types.ts     # TypeScript interfaces
│   └── public/
│       └── appsettings.js  # Runtime client configuration
├── server/          # WebSocket coordination server (port 15001 / 8080 external)
│   └── src/
│       ├── server.ts       # Main server entry
│       ├── RoomManager.ts  # Room/user management
│       ├── types.ts        # Server-side types
│       └── appsettings.json
├── publisher/       # Rust VOD MP4-to-MOQT publisher
│   └── src/
│       ├── main.rs
│       ├── moqpublisher.rs
│       ├── moq_publisher_client.rs
│       └── indexer.rs
└── moqtail-pub/     # Rust live media publisher (ffmpeg → TCP → MOQT)
    └── src/
        ├── main.rs
        ├── client.rs
        ├── mp4_processor.rs
        ├── catalog.rs
        ├── timeline.rs
        ├── timeline_producer.rs
        ├── models.rs
        └── tcp_listener.rs
```

## Common Commands

### Client (apps/client)
```bash
npm run dev      # Start Vite dev server with HMR
npm run build    # TypeScript + Vite production build
npm run lint     # Run ESLint
```

### Server (apps/server)
```bash
npm run dev      # Run with ts-node (development)
npm run build    # Compile TypeScript
npm run start    # Run compiled JavaScript
npm run watch    # TypeScript in watch mode
```

### Publisher VOD (apps/publisher)
```bash
cargo build
cargo run -- <mp4_file>
```

### Publisher Live (apps/moqtail-pub)
```bash
cargo build
cargo run -- <cli args>   # See clap --help for options; receives ffmpeg input via TCP
```

### Full Stack (Docker)
```bash
docker compose -f docker-compose.dev.yml up --build   # Development (hot reload)
docker compose up --build                              # Production
docker compose down
```

### Workspace Root
```bash
npm install      # Install all workspace dependencies
npm run build    # Build all packages
npm run lint     # Lint all packages
```

## Architecture

### Synchronization Model
- **Leader-Follower**: One user controls playback, others follow
- **Adaptive Sync**: Three modes based on drift:
  - Stay (±200ms): No adjustment
  - Pace (200ms-1s): Speed up/down 5-20%
  - Skip (>1s): Seek to leader position

### Key Services
- **MOQT Relay** (port 4448/UDP): Routes media streams between publishers and subscribers
- **WebSocket Server** (port 8080): Coordinates sync, rooms, presence
- **Client**: Subscribes to MOQT streams, publishes webcam/mic via MOQT

### MOQT Track Naming
Tracks follow the pattern: `watchparty/{roomId}/{userId}/{mediaType}`

### Media Encoding
- Video: H.264 Baseline (640×360, 25fps, 300 Kbps)
- Audio: Opus (48 kHz, mono, 64 Kbps)

### MOQT Subscribe Filters
All subscriptions use `NextGroupStart` filter type (set across all filter usages in `moq-api.ts`).

## Key Types

- `selectedContent` (formerly `mediaName`/`mediaTrackName`): the name of the currently selected video/content in both client and server types

## Configuration

### Server (apps/server/src/appsettings.json)
- `maxRoomCount`: Maximum concurrent rooms (default: 4)
- `maxUsersPerRoom`: Maximum users per room (default: 21)
- `videoCatalog`: Available videos to stream

### Client (apps/client/public/appsettings.js)
- Sync thresholds: `deadzoneSeconds`, `skipThresholdSeconds`
- Buffer settings: `fetchAheadSeconds`, `backBufferSeconds`
- Encoder configs: `videoEncoderConfig`, `audioEncoderConfig`

## Code Patterns

- **Hooks**: Reusable logic in `src/hooks/` (useSyncPlayback, useWebcamPublisher)
- **Services**: Business logic abstraction in `src/services/`
- **Workers**: Expensive computations offloaded to Web Workers
- **Types**: Centralized in `types.ts` files for API contracts

## Development Notes

- All `.ts`/`.tsx` files require Apache 2.0 license headers
- EditorConfig validation runs in CI
- TLS certificates needed for local dev: run `mkcert` commands from README (WebTransport requires valid TLS)
- Browser requires WebTransport and WebCodecs support (Chrome/Edge 94+)
- Rust workspace is at the repo root (`Cargo.toml`) covering `apps/publisher` and `apps/moqtail-pub`
