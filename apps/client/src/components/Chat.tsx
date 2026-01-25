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

import { useState, useRef, useEffect } from 'react'

interface ChatMessage {
  sender: string
  text: string
  time: string
}

interface ChatProps {
  messages: ChatMessage[]
  onSendMessage: (message: string) => void
  currentUserName?: string
}

function Chat({ messages, onSendMessage, currentUserName = 'You' }: ChatProps) {
  const [chatMessage, setChatMessage] = useState('')
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const emojiPickerRef = useRef<HTMLDivElement>(null)

  const quickEmojis = ['👍', '⚡️', '😀', '😂', '✅', '🎉']
  
  const emojiCategories = {
    Faces: ['😀', '😂', '😍', '😊', '😉', '😎', '🤔', '😮', '😢', '😭', '😡', '🤯', '🙄', '😴'],
    Gestures: ['👍', '👎', '👏', '🙌', '👋', '✌️', '🤞', '🤝', '🙏', '💪', '👌', '🤟', '✊', '👊'],
    Hearts: ['⚡️', '💯', '⭐', '✅', '⏳'],
    Objects: ['🎉', '🎊', '🎈', '🎁', '🎂', '🎵', '🏆', '🎯'],
  }

  const allEmojis = Object.values(emojiCategories).flat()

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Close emoji picker when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: globalThis.MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false)
      }
    }
    if (showEmojiPicker) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showEmojiPicker])

  const handleSend = () => {
    if (chatMessage.trim()) {
      onSendMessage(chatMessage)
      setChatMessage('')
    }
  }

  const addEmoji = (emoji: string) => {
    setChatMessage((prev: string) => prev + emoji)
    setShowEmojiPicker(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const renderMessageWithEmojis = (text: string) => {
    const emojiOnlyRegex = /^[\p{Emoji_Presentation}\p{Emoji}\uFE0F\s]+$/u
    const isEmojiOnly = emojiOnlyRegex.test(text) && text.trim().length <= 10

    if (isEmojiOnly) {
      return <span style={{ fontSize: '2em', lineHeight: '1' }}>{text}</span>
    }

    return text
  }

  return (
    <div className="chat-container">
      {/* Chat Header */}
      <div className="chat-header">
        <div className="chat-header-left">
          <span className="chat-icon">💬</span>
          <h3 className="chat-title">Chat</h3>
        </div>
      </div>

      {/* Chat Messages */}
      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <p>No messages yet</p>
            <p className="chat-empty-hint">Be the first to say hello! 👋</p>
          </div>
        ) : (
          messages.map((msg, i) => {
            const isOwnMessage = msg.sender === 'You' || msg.sender === currentUserName
            return (
              <div key={i} className={`chat-message ${isOwnMessage ? 'chat-message-own' : 'chat-message-other'}`}>
                <div className="chat-message-header">
                  <span className="chat-sender">{isOwnMessage ? 'You' : msg.sender}</span>
                  <span className="chat-time">{msg.time}</span>
                </div>
                <div className={`chat-bubble ${isOwnMessage ? 'chat-bubble-own' : 'chat-bubble-other'}`}>
                  {renderMessageWithEmojis(msg.text)}
                </div>
              </div>
            )
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Chat Input */}
      <div className="chat-input-container">
        {/* Quick Emoji Reactions */}
        <div className="chat-quick-emojis">
          <span className="quick-emoji-label">Quick:</span>
          {quickEmojis.map((emoji, index) => (
            <button
              key={index}
              onClick={() => addEmoji(emoji)}
              className="quick-emoji-btn"
              title={`Add ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        {/* Emoji Picker */}
        {showEmojiPicker && (
          <div ref={emojiPickerRef} className="emoji-picker">
            <div className="emoji-picker-header">
              <p className="emoji-picker-title">Choose an emoji</p>
            </div>
            <div className="emoji-picker-grid">
              {allEmojis.map((emoji, index) => (
                <button
                  key={index}
                  onClick={() => addEmoji(emoji)}
                  className="emoji-picker-btn"
                  title={`Add ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="chat-input-row">
          <div className="chat-input-wrapper">
            <input
              type="text"
              value={chatMessage}
              onChange={(e) => setChatMessage(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type a message..."
              className="chat-input"
            />
            <button
              onClick={() => setShowEmojiPicker(!showEmojiPicker)}
              className="emoji-toggle-btn"
              title="Add emoji"
            >
              😊
            </button>
          </div>
          <button onClick={handleSend} className="chat-send-btn" title="Send message">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}

export default Chat
