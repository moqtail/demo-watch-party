/**
 * Copyright 2026 The MOQtail Authors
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

/**
 * The Video.js v10 integration: `<moqtail-player>` and `<moqtail-skin>` around `<moqtail-video>`.
 * The player is the video preset plus the live feature, and the skin is the default video skin
 * with a Live button, which shows only for live streams, and no time slider without anything to seek.
 *
 * Copied from moqtail/moqtail `apps/client-js/src/lib/videojs.ts`: the library doesn't export it
 * (see docs/api-findings.md).
 */
import '@videojs/html/video/skin';
import '@videojs/html/ui/live-button';
import { createPlayer, liveFeature, MediaAttachMixin } from '@videojs/html';
import { videoFeatures, VideoSkinElement } from '@videojs/html/video';
import { MOQtailVideoElement } from 'moqtail/player/component';
import { allowControl } from '@/lib/party/control';
import SKIN_CSS from './videojs.css?raw';

const skinSheet = new CSSStyleSheet();
skinSheet.replaceSync(SKIN_CSS);

const { PlayerElement } = createPlayer({ features: [...videoFeatures, liveFeature] });

class MOQtailSkinElement extends VideoSkinElement {
  static {
    const template = VideoSkinElement.template!.cloneNode(true) as HTMLTemplateElement;
    const button = document.createElement('media-live-button');
    button.className = 'media-button media-live-button';
    const spacer = document.createElement('div');
    spacer.className = 'video-controls-spacer';
    spacer.setAttribute('aria-hidden', 'true');
    const slider = template.content.querySelector('.video-time-slider-group')!;
    slider.before(button);
    slider.after(spacer);
    this.template = template;
  }

  constructor() {
    super();
    this.shadowRoot!.adoptedStyleSheets = [...this.shadowRoot!.adoptedStyleSheets, skinSheet];
  }
}

// Video.js finds its media through this mixin, as its own media elements do
class MOQtailVideo extends MediaAttachMixin(MOQtailVideoElement) {
  // custom-media-element treats `crossorigin` as a boolean attribute, so the inherited getter
  // returns `false` and Video.js's text-track feature throws on `crossOrigin.toLowerCase()`.
  // Reflect it as a string, like HTMLMediaElement (see docs/api-findings.md).
  get crossOrigin(): string | null {
    return this.getAttribute('crossorigin');
  }
  set crossOrigin(value: string | null) {
    if (value === null) this.removeAttribute('crossorigin');
    else this.setAttribute('crossorigin', value);
  }

  // Playback controls go through the room's gate (lib/party/control.ts)
  play(): Promise<void> {
    return allowControl({ action: 'play' }) ? super.play() : Promise.resolve();
  }
  pause(): void {
    if (allowControl({ action: 'pause' })) super.pause();
  }
  get currentTime(): number {
    return super.currentTime;
  }
  set currentTime(value: number) {
    if (allowControl({ action: 'seek', position: value })) super.currentTime = value;
  }
}

const elements: [string, CustomElementConstructor][] = [
  ['moqtail-video', MOQtailVideo],
  ['moqtail-player', class extends PlayerElement {}],
  ['moqtail-skin', MOQtailSkinElement],
];
for (const [name, element] of elements) {
  if (!customElements.get(name)) customElements.define(name, element);
}
