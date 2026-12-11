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
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { HashRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@/components/theme-provider';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { store } from '@/store';
import RequireParty from '@/components/RequireParty';
import Entry from '@/routes/Entry';
import Lobby from '@/routes/Lobby';
import Room from '@/routes/Room';
import Watch from '@/routes/Watch';
import Arch from '@/routes/Arch';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
        <TooltipProvider>
          <HashRouter>
            <Routes>
              <Route path="/" element={<Entry />} />
              <Route
                path="/lobby"
                element={
                  <RequireParty>
                    <Lobby />
                  </RequireParty>
                }
              />
              <Route
                path="/room/:room"
                element={
                  <RequireParty>
                    <Room />
                  </RequireParty>
                }
              />
              {/* Watch alone, outside any room */}
              <Route path="/watch" element={<Watch />} />
              <Route path="/arch" element={<Arch />} />
            </Routes>
          </HashRouter>
          <Toaster position="top-center" />
        </TooltipProvider>
      </ThemeProvider>
    </Provider>
  </StrictMode>,
);
