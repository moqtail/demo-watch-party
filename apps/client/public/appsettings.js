window.appSettings = {
  groupsPerSecond: 1,
  objectsPerGroup: 48,
  fetchAheadSeconds: 5,
  backBufferSeconds: 5,
  maxBufferSeconds: 20,
  fetchThrottleMs: 50,
  autoPlayDelayMs: 2000,
  defaultMaxAllowedDriftMs: 500,
  syncMinAllowedDriftMs: 200,
  syncMaxAllowedDriftMs: 3000,
  deltaThresholdSeconds: 0.5,
  leaderBroadcastIntervalMs: 100,
  wsUrl: "ws://localhost:8080",
  wsReconnectDelayMs: 3000,
  relayUrl: "https://localhost:4433",
  // Webcam video encoder config (360p for low bandwidth)
  videoEncoderConfig: {
    codec: "avc1.42E01F", // H.264 Baseline Level 3.1
    width: 640,
    height: 360,
    bitrate: 300000, // 300 Kbps
    framerate: 25,
    latencyMode: "realtime",
  },
  earlyDiscardPolicy: { subgroupReceiveTimeout: 2000 },
  // Microphone audio encoder config
  audioEncoderConfig: {
    codec: "opus",
    sampleRate: 48000,
    numberOfChannels: 1, // Mono
    bitrate: 64000, // 64 Kbps
  },
};
