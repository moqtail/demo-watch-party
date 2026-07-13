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

import { useState, useRef, useEffect, type ReactNode } from 'react'

interface InfoCardProps {
  title: string
  children: ReactNode
}

function InfoCard({ title, children }: InfoCardProps) {
  const [showTooltip, setShowTooltip] = useState(false)
  const [isClickedOpen, setIsClickedOpen] = useState(false)
  const tooltipRef = useRef<HTMLDivElement>(null)

  const handleClick = () => {
    setIsClickedOpen(!isClickedOpen)
  }

  const handleMouseEnter = () => {
    if (!isClickedOpen) {
      setShowTooltip(true)
    }
  }

  const handleMouseLeave = () => {
    if (!isClickedOpen) {
      setShowTooltip(false)
    }
  }

  useEffect(() => {
    const handleOutsideClick = (e: globalThis.MouseEvent) => {
      if (tooltipRef.current && !tooltipRef.current.contains(e.target as Node)) {
        setIsClickedOpen(false)
      }
    }

    if (isClickedOpen) {
      document.addEventListener('click', handleOutsideClick)
      return () => document.removeEventListener('click', handleOutsideClick)
    }
  }, [isClickedOpen])

  return (
    <div className="info-card-wrapper" ref={tooltipRef}>
      <button
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        className="info-card-trigger"
        title="Click or hover for more information"
      >
        <span className="info-card-icon">ℹ</span>
      </button>
      {(showTooltip || isClickedOpen) && (
        <div className="info-card-tooltip">
          <p className="info-card-title">{title}</p>
          <div className="info-card-content">{children}</div>
        </div>
      )}
    </div>
  )
}

export default InfoCard
