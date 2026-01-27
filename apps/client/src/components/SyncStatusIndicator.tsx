/**
 * Copyright 2025 The MOQtail Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useState, useEffect, useRef } from 'react';
import type { UserRole } from '../types';

interface SyncStatusIndicatorProps {
  role: UserRole;
  roomId: string;
  leaderName: string | null;
  totalUsers: number;
  syncDelta?: number; // For followers - difference from leader in seconds
  isConnected: boolean;
  
  // -- NEW PROPS START --
  skipThreshold?: number;
  onSkipThresholdChange?: (val: number) => void;
  
  deadzone?: number;
  onDeadzoneChange?: (val: number) => void;
  
  pacingRate?: number;
  onPacingRateChange?: (val: number) => void;
  // -- NEW PROPS END --

  minDriftMs?: number; // Minimum allowed drift in milliseconds
  maxDriftMs?: number; // Maximum allowed drift in milliseconds
}

export function SyncStatusIndicator({
  role,
  roomId,
  leaderName,
  totalUsers,
  syncDelta,
  isConnected,
  
  // Defaults matching App.tsx
  skipThreshold = 0.5,
  onSkipThresholdChange,
  deadzone = 0.05,
  onDeadzoneChange,
  pacingRate = 0.2,
  onPacingRateChange,

  minDriftMs = 10,
  maxDriftMs = 5000,
}: SyncStatusIndicatorProps) {
  const [showSettings, setShowSettings] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);

  // Close settings when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target as Node)) {
        setShowSettings(false);
      }
    };

    if (showSettings) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showSettings]);

  // Determine status based on the 3 zones
  const getSyncStatusInfo = () => {
    if (!isConnected) return { text: '🔴 Disconnected', color: '#dc3545' };
    if (role === 'leader') return { text: '✓ Broadcasting', color: '#577B9F' };
    if (syncDelta === undefined) return { text: '⏳ Waiting...', color: '#6c757d' };

    const absDelta = Math.abs(syncDelta);

    // Zone 1: Stay (Perfect)
    if (absDelta <= deadzone) {
      return { text: '✓ Perfect Sync', color: '#28a745' }; // Green
    }
    // Zone 2: Pace (Catching up)
    if (absDelta <= skipThreshold) {
      return { text: '⚠ Pacing', color: '#fd7e14' }; // Orange
    }
    // Zone 3: Skip (Drifted too far)
    return { text: '❌ Out of Sync', color: '#dc3545' }; // Red
  };

  const { text: statusText, color: statusColor } = getSyncStatusInfo();

  return (
    <div
      style={{
        padding: '16px',
        backgroundColor: '#ffffff',
        borderRadius: '8px',
        border: '2px solid #dee2e6',
        marginBottom: '16px',
      }}
    >
      <div style={{ marginBottom: '12px' }}>
        <h3 style={{ margin: 0, marginBottom: '8px', fontSize: '18px', color: '#212529' }}>
          🍿 Room: {roomId}
        </h3>
        <div style={{ display: 'flex', gap: '16px', fontSize: '14px', color: '#495057' }}>
          <span>👤 {totalUsers === 1 ? 'User' : 'Users'}: {totalUsers}</span>
          {role === 'leader' ? (
            <span style={{ fontWeight: 'bold', color: '#577B9F' }}>👑 You are the Leader</span>
          ) : (
            <span>
              👑 Leader: {leaderName || 'None'}
            </span>
          )}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 12px',
          backgroundColor: '#f8f9fa',
          borderRadius: '6px',
          borderLeft: `4px solid ${statusColor}`,
          position: 'relative',
        }}
      >
        <span style={{ fontWeight: '600', color: '#212529' }}>Status:</span>
        <span style={{ color: statusColor, fontWeight: '600' }}>
          {statusText}
        </span>
        {role === 'follower' && syncDelta !== undefined && (
          <span style={{ fontSize: '12px', color: '#6c757d', marginLeft: '8px', fontFamily: 'monospace' }}>
            {syncDelta > 0 ? '+' : ''}{(syncDelta * 1000).toFixed(0)}ms
          </span>
        )}
        
        {/* Settings Toggle Button */}
        {role === 'follower' && (
          <div ref={settingsRef} style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>
            <button
              onClick={() => setShowSettings(!showSettings)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                fontSize: '16px',
                padding: '4px',
                display: 'flex',
                alignItems: 'center',
                color: showSettings ? '#212529' : '#495057',
                transform: showSettings ? 'rotate(90deg)' : 'none',
                transition: 'transform 0.2s'
              }}
              title="Adjust sync settings"
            >
              ⚙️
            </button>

            {/* Settings Popover */}
            {showSettings && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  right: '0',
                  marginTop: '6px',
                  padding: '16px',
                  backgroundColor: 'white',
                  borderRadius: '8px',
                  border: '1px solid #dee2e6',
                  boxShadow: '0 4px 15px rgba(0,0,0,0.15)',
                  zIndex: 1000,
                  width: '260px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                  textAlign: 'left'
                }}
              >
                <div style={{ borderBottom: '1px solid #eee', paddingBottom: '8px', marginBottom: '4px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 'bold', color: '#212529' }}>Sync Configuration</span>
                </div>

                {/* 1. Deadzone Setting */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
                    <span style={{ fontWeight: '600', color: '#495057' }}>Stable Zone (Synced)</span>
                    <span style={{ color: '#577B9F' }}>{(deadzone * 1000).toFixed(0)}ms</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="500"
                    step="10"
                    value={deadzone * 1000}
                    onChange={(e) => onDeadzoneChange?.(parseInt(e.target.value) / 1000)}
                    style={{ width: '100%', cursor: 'pointer' }}
                  />
                  <div style={{ fontSize: '10px', color: '#6c757d', marginTop: '2px' }}>
                    Drift below this value is ignored.
                  </div>
                </div>

                {/* 2. Skip Threshold Setting */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
                    <span style={{ fontWeight: '600', color: '#495057' }}>Force Jump Threshold</span>
                    <span style={{ color: '#577B9F' }}>{(skipThreshold * 1000).toFixed(0)}ms</span>
                  </div>
                  <input
                    type="range"
                    min={500}
                    max={2000}
                    step="50"
                    value={skipThreshold * 1000}
                    onChange={(e) => onSkipThresholdChange?.(parseInt(e.target.value) / 1000)}
                    style={{ width: '100%', cursor: 'pointer' }}
                  />
                  <div style={{ fontSize: '10px', color: '#6c757d', marginTop: '2px' }}>
                    Force jump if drift exceeds this value.
                  </div>
                </div>

                {/* 3. Pacing Rate Setting */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
                    <span style={{ fontWeight: '600', color: '#495057' }}>Speed Adjustment Rate</span>
                    <span style={{ color: '#577B9F' }}>±{(pacingRate * 100).toFixed(0)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="50"
                    step="5"
                    value={pacingRate * 100}
                    onChange={(e) => onPacingRateChange?.(parseInt(e.target.value) / 100)}
                    style={{ width: '100%', cursor: 'pointer' }}
                  />
                  <div style={{ fontSize: '10px', color: '#6c757d', marginTop: '2px' }}>
                    Adjust playback speed rate (speed up or slow down) to sync with the leader.
                  </div>
                </div>

              </div>
            )}
          </div>
        )}
      </div>

      {role === 'follower' && (
        <div
          style={{
            marginTop: '12px',
            padding: '8px',
            backgroundColor: '#fff3cd',
            border: '1px solid #ffc107',
            borderRadius: '4px',
            fontSize: '12px',
            color: '#856404',
          }}
        >
          ℹ️ Playback controlled by leader. 
          {Math.abs(syncDelta || 0) > deadzone && Math.abs(syncDelta || 0) < skipThreshold 
            ? <span> <strong>Adjusting speed</strong> to sync...</span>
            : <span> Controls disabled.</span>
          }
        </div>
      )}
    </div>
  );
}