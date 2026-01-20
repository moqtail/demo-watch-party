# Watch Party Webcam Publishing Implementation

This document details all code changes made to add webcam/microphone publishing capabilities to the Watch Party demo application.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Client (React)                           │
│  ┌─────────────────┐  ┌──────────────────┐  ┌────────────────┐ │
│  │   App.tsx       │  │ useWebcamPublisher│  │ SyncPlayService│ │
│  │ - Participant UI│  │ - Video encoder   │  │ - Media state  │ │
│  │ - Toggle buttons│  │ - Audio encoder   │  │   updates      │ │
│  └─────────────────┘  └──────────────────┘  └────────────────┘ │
│           │                    │                     │          │
│           │                    │                     │          │
│           ▼                    ▼                     ▼          │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │              MOQT Client (moqtail-ts)                       ││
│  │  - Announces webcam/audio tracks                            ││
│  │  - Publishes encoded frames via LiveTrackSource             ││
│  └─────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     MOQT Relay Server                           │
│  - Receives announced tracks                                    │
│  - Routes media to subscribers                                  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                   WebSocket Server (Node.js)                    │
│  ┌─────────────────┐  ┌──────────────────────────────────────┐ │
│  │   server.ts     │  │         RoomManager.ts               │ │
│  │ - Message router│  │ - User media state                   │ │
│  │ - Connection mgr│  │ - Broadcast participant updates      │ │
│  └─────────────────┘  └──────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

## File Changes Summary

### Client-Side Changes

#### 1. `apps/client/src/hooks/useWebcamPublisher.ts` (NEW FILE)

A new hook that provides webcam and microphone publishing capabilities.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `generateTrackName(roomId, userId, trackType)` | Generates unique track paths like `watchparty/{roomId}/{userId}/video` |
| `startVideoPublisher(moqClient, stream, trackPath)` | Captures webcam frames, encodes with H.264, publishes to MOQT |
| `startAudioPublisher(moqClient, stream, trackPath)` | Captures microphone audio, encodes with Opus, publishes to MOQT |
| `getUserMediaStream(video, audio)` | Wrapper for `navigator.mediaDevices.getUserMedia` |
| `stopMediaStream(stream)` | Utility to stop all tracks in a MediaStream |

**Video Publishing Flow:**
1. Acquire webcam via `getUserMedia`
2. Create `MediaStreamTrackProcessor` to read video frames
3. Encode frames using `VideoEncoder` (H.264 Baseline)
4. Wrap in `MoqtObject` and publish via `LiveTrackSource`
5. Keyframes inserted every 50 frames (2s at 25fps)

**Audio Publishing Flow:**
1. Acquire microphone via `getUserMedia`
2. Create Web Audio API `AudioContext` and `ScriptProcessor`
3. Encode audio samples using `AudioEncoder` (Opus)
4. Wrap in `MoqtObject` and publish via `LiveTrackSource`
5. Group increments every 2 seconds

---

#### 2. `apps/client/src/types.ts`

Added new interfaces for participant and media state management:

```typescript
// Participant representation for UI
interface Participant {
  id: string;
  name: string;
  isCameraOn: boolean;
  isMicOn: boolean;
  isLocal: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}

// Message sent from client to server when media state changes
interface MediaStateUpdateMessage {
  type: "media-state-update";
  isCameraOn: boolean;
  isMicOn: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}

// Message broadcast from server to all room participants
interface ParticipantMediaUpdateMessage {
  type: "participant-media-update";
  userId: string;
  userName: string;
  isCameraOn: boolean;
  isMicOn: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}
```

Updated `RoomStateMessage.users` array to include media state:
```typescript
users: Array<{
  id: string;
  name: string;
  role: UserRole;
  isCameraOn: boolean;
  isMicOn: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}>;
```

---

#### 3. `apps/client/src/pages/App.tsx`

**New Imports:**
```typescript
import type { Participant, MediaStateUpdateMessage, ParticipantMediaUpdateMessage } from '../types'
import { getActiveMoqClient } from '../moq-api'
import {
  generateTrackName,
  startVideoPublisher,
  startAudioPublisher,
  getUserMediaStream,
  stopMediaStream,
} from '../hooks/useWebcamPublisher'
```

**New State:**
```typescript
const [participants, setParticipants] = useState<Participant[]>([])
const [isCameraOn, setIsCameraOn] = useState(false)
const [isMicOn, setIsMicOn] = useState(false)
const localStreamRef = useRef<MediaStream | null>(null)
const localVideoRef = useRef<HTMLVideoElement>(null)
const videoPublisherRef = useRef<{ stop: () => Promise<void> } | null>(null)
const audioPublisherRef = useRef<{ stop: () => Promise<void> } | null>(null)
const videoTrackNameRef = useRef<string | null>(null)
const audioTrackNameRef = useRef<string | null>(null)
```

**New Handlers:**
- `sendMediaStateUpdate()` - Sends media state to server
- `handleToggleCamera()` - Toggles webcam on/off, starts/stops video publishing
- `handleToggleMic()` - Toggles microphone on/off, starts/stops audio publishing

**Updated `handleLeaveRoom()`:**
- Now cleans up webcam/mic publishers before leaving
- Stops local media stream
- Resets camera/mic state

**New Effects:**
- Syncs `participants` state with `roomState.users`
- Listens for `participant-media-update` messages from server
- Cleanup on unmount

**Updated JSX:**
- Dynamic participant grid that renders actual room participants
- Self (local user) card with working camera/mic toggle buttons
- Placeholder cards for empty seats (up to 4 participants shown)

---

#### 4. `apps/client/src/pages/App.css`

Added new CSS classes:
```css
.participant-badge-muted    /* Gray badge for muted users */
.participant-control-btn.active  /* Green highlight for active buttons */
.participant-card-empty     /* Dashed border for placeholder cards */
```

---

#### 5. `apps/client/src/moq-api.ts`

Added new export:
```typescript
export function getActiveMoqClient(): MOQtailClient | null {
  return moqClient;
}
```

---

#### 6. `apps/client/src/services/SyncPlayService.ts`

Added new methods:
```typescript
// Import
import type { MediaStateUpdateMessage } from '../types';

// Public method to send media state updates
sendMessage(message: MediaStateUpdateMessage | Record<string, unknown>): void

// Get underlying WebSocket for direct message handling
getWebSocket(): WebSocket | null
```

---

#### 7. `apps/client/public/appsettings.js`

Added encoder configuration:
```javascript
// Webcam video encoder config (360p for low bandwidth)
videoEncoderConfig: {
  codec: "avc1.42E01F", // H.264 Baseline Level 3.1
  width: 640,
  height: 360,
  bitrate: 300000, // 300 Kbps
  framerate: 25,
  latencyMode: "realtime",
},
// Microphone audio encoder config
audioEncoderConfig: {
  codec: "opus",
  sampleRate: 48000,
  numberOfChannels: 1, // Mono
  bitrate: 64000, // 64 Kbps
},
```

---

### Server-Side Changes

#### 1. `apps/server/src/types.ts`

Updated `User` interface:
```typescript
interface User {
  // ... existing fields
  isCameraOn: boolean;
  isMicOn: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}
```

Added message types:
```typescript
interface MediaStateUpdateMessage {
  type: 'media-state-update';
  isCameraOn: boolean;
  isMicOn: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}

interface ParticipantMediaUpdateMessage {
  type: 'participant-media-update';
  userId: string;
  userName: string;
  isCameraOn: boolean;
  isMicOn: boolean;
  videoTrackName: string | null;
  audioTrackName: string | null;
}
```

Updated `RoomStateMessage.users` to include media fields.

Updated `ClientMessage` union to include `MediaStateUpdateMessage`.

---

#### 2. `apps/server/src/server.ts`

Added import:
```typescript
import type { MediaStateUpdateMessage } from './types';
```

Added message handler case:
```typescript
case 'media-state-update':
  handleMediaStateUpdate(ws, message);
  break;
```

Added handler function:
```typescript
function handleMediaStateUpdate(ws: WebSocket, message: MediaStateUpdateMessage): void {
  const connection = connectionToUserId.get(ws);
  if (!connection) {
    console.warn('Media state update from unknown connection');
    return;
  }

  roomManager.handleMediaStateUpdate(
    connection.roomId,
    connection.userId,
    message.isCameraOn,
    message.isMicOn,
    message.videoTrackName,
    message.audioTrackName
  );
}
```

---

#### 3. `apps/server/src/RoomManager.ts`

Added import:
```typescript
import type { ParticipantMediaUpdateMessage } from './types';
```

Updated `joinRoom()` to initialize media fields:
```typescript
const user: User = {
  // ... existing fields
  isCameraOn: false,
  isMicOn: false,
  videoTrackName: null,
  audioTrackName: null,
};
```

Added new method:
```typescript
handleMediaStateUpdate(
  roomId: string,
  userId: string,
  isCameraOn: boolean,
  isMicOn: boolean,
  videoTrackName: string | null,
  audioTrackName: string | null
): void {
  const room = this.rooms.get(roomId);
  if (!room) return;

  const user = room.users.get(userId);
  if (!user) return;

  // Update user's media state
  user.isCameraOn = isCameraOn;
  user.isMicOn = isMicOn;
  user.videoTrackName = videoTrackName;
  user.audioTrackName = audioTrackName;

  // Broadcast to all users in the room
  const updateMessage: ParticipantMediaUpdateMessage = {
    type: 'participant-media-update',
    userId,
    userName: user.name,
    isCameraOn,
    isMicOn,
    videoTrackName,
    audioTrackName,
  };

  this.broadcastToRoom(roomId, updateMessage);
}
```

Updated `sendRoomState()` to include media fields in user list.

---

## Message Flow

### Toggling Camera On

```
┌─────────┐          ┌─────────────┐          ┌────────────┐
│  User   │          │   Client    │          │   Server   │
└────┬────┘          └──────┬──────┘          └─────┬──────┘
     │ Click Camera         │                       │
     │ Button               │                       │
     │─────────────────────>│                       │
     │                      │ getUserMedia()        │
     │                      │ startVideoPublisher() │
     │                      │ ───────────────────>  │ (to MOQT Relay)
     │                      │                       │
     │                      │ media-state-update    │
     │                      │──────────────────────>│
     │                      │                       │ Update user state
     │                      │                       │ Broadcast to room
     │                      │ participant-media-    │
     │                      │ update (all users)    │
     │                      │<──────────────────────│
     │ Update UI            │                       │
     │<─────────────────────│                       │
```

### Remote User Subscribing to Video

The video subscription for remote participants is **not yet implemented**. This would require:
1. Adding a subscriber hook that uses `moqClient.subscribe()` 
2. Decoding the received video/audio frames
3. Rendering to a `<video>` element

---

## Configuration

### Video Encoding
| Parameter | Value | Notes |
|-----------|-------|-------|
| Codec | H.264 Baseline | `avc1.42E01F` (Level 3.1) |
| Resolution | 640×360 | Low bandwidth friendly |
| Bitrate | 300 Kbps | Suitable for webcam |
| Framerate | 25 fps | Standard for real-time |
| Latency Mode | realtime | Low latency encoding |
| Keyframe Interval | 50 frames | ~2 seconds |

### Audio Encoding
| Parameter | Value | Notes |
|-----------|-------|-------|
| Codec | Opus | WebRTC standard |
| Sample Rate | 48 kHz | High quality |
| Channels | 1 (Mono) | Reduce bandwidth |
| Bitrate | 64 Kbps | Good for speech |

---

## Track Naming Convention

Track paths follow this pattern:
```
watchparty/{roomId}/{userId}/video
watchparty/{roomId}/{userId}/audio
```

Example:
```
watchparty/abc123/user-uuid-456/video
watchparty/abc123/user-uuid-456/audio
```

---

## Browser Requirements

- **WebTransport**: Required for MOQT connection
- **MediaStreamTrackProcessor**: Required for video frame processing
- **VideoEncoder/AudioEncoder**: Required for WebCodecs encoding
- **getUserMedia**: Required for webcam/microphone access

Chrome/Edge 94+ recommended. Enable `chrome://flags/#webtransport-developer-mode` for local testing.

---

## Future Enhancements

1. **Video Subscription**: Add subscriber logic to receive and decode remote participant video streams
2. **Audio Mixing**: Mix multiple audio streams for playback
3. **Mute for Self**: Allow muting individual remote participants locally
4. **Video Quality Adaptation**: Adjust encoding quality based on network conditions
5. **Screen Sharing**: Add screen capture and publishing support

---

## Files Modified Summary

| File | Change Type | Description |
|------|-------------|-------------|
| `apps/client/src/hooks/useWebcamPublisher.ts` | **NEW** | Webcam/mic publishing hook |
| `apps/client/src/types.ts` | Modified | Added participant & media types |
| `apps/client/src/pages/App.tsx` | Modified | UI + webcam integration |
| `apps/client/src/pages/App.css` | Modified | New button/badge styles |
| `apps/client/src/moq-api.ts` | Modified | Added getActiveMoqClient |
| `apps/client/src/services/SyncPlayService.ts` | Modified | Added sendMessage & getWebSocket |
| `apps/client/public/appsettings.js` | Modified | Added encoder configs |
| `apps/server/src/types.ts` | Modified | Added media types |
| `apps/server/src/server.ts` | Modified | Added media state handler |
| `apps/server/src/RoomManager.ts` | Modified | Added handleMediaStateUpdate |
