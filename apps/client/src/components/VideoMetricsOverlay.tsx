/**
 * Copyright 2025 The MOQtail Authors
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

import React from 'react'

export interface VideoMetrics {
  videoLatency: number
  audioLatency: number
  videoBitrate: number
  audioBitrate: number
  lastUpdated: number
}

interface VideoMetricsOverlayProps {
  metrics: VideoMetrics
}

const VideoMetricsOverlay: React.FC<VideoMetricsOverlayProps> = ({ metrics }) => {
  return (
    <div
      style={{
        position: 'absolute',
        top: 8,
        left: 8,
        right: 8,
        backgroundColor: 'rgba(0, 0, 0, 0.75)',
        color: '#fff',
        padding: '8px 10px',
        borderRadius: 6,
        fontSize: 11,
        fontFamily: 'monospace',
        zIndex: 20,
        pointerEvents: 'none',
      }}
    >
      <div style={{ marginBottom: 4, fontWeight: 'bold', color: '#10b981' }}>📊 Live Metrics</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 12px' }}>
        <div>
          <span style={{ color: '#9ca3af' }}>Video Latency:</span>
          <span style={{ color: metrics.videoLatency > 200 ? '#ef4444' : '#22c55e', marginLeft: 4 }}>
            {metrics.videoLatency.toFixed(0)} ms
          </span>
        </div>
        <div>
          <span style={{ color: '#9ca3af' }}>Audio Latency:</span>
          <span style={{ color: metrics.audioLatency > 200 ? '#ef4444' : '#22c55e', marginLeft: 4 }}>
            {metrics.audioLatency.toFixed(0)} ms
          </span>
        </div>
        <div>
          <span style={{ color: '#9ca3af' }}>Video Bitrate:</span>
          <span style={{ color: '#3b82f6', marginLeft: 4 }}>
            {metrics.videoBitrate.toFixed(0)} Kbps
          </span>
        </div>
        <div>
          <span style={{ color: '#9ca3af' }}>Audio Bitrate:</span>
          <span style={{ color: '#6b7280', marginLeft: 4 }}>
            {metrics.audioBitrate.toFixed(0)} Kbps
          </span>
        </div>
      </div>
    </div>
  )
}

export default VideoMetricsOverlay
