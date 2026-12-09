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
import { FlaskConical, MonitorPlay, Tv, type LucideIcon } from 'lucide-react';
import { FaGear } from 'react-icons/fa6';
import ChannelList from '@/components/ChannelList';
import { CONTROL_BUTTON } from '@/components/controls';
import PlayerTab from '@/components/Settings/PlayerTab';
import ResearchTab from '@/components/Settings/ResearchTab';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { useAppDispatch, useAppSelector } from '@/store';
import {
  openSettings,
  setSettingsOpen,
  setSettingsTab,
  SETTINGS_TABS,
  type SettingsTab,
} from '@/store/generalSlice';

const TABS: Record<SettingsTab, { icon: LucideIcon; content: () => React.ReactNode }> = {
  Channel: { icon: Tv, content: () => <ChannelList className="rounded-md border" /> },
  Player: { icon: MonitorPlay, content: () => <PlayerTab /> },
  Research: { icon: FlaskConical, content: () => <ResearchTab /> },
};

/** ABR's Settings dialog: a sidebar of tabs on desktop, a row of buttons on mobile. */
export default function Settings() {
  const dispatch = useAppDispatch();
  const open = useAppSelector(s => s.general.settingsOpen);
  const tab = useAppSelector(s => s.general.settingsTab);

  return (
    <Dialog open={open} onOpenChange={o => dispatch(setSettingsOpen(o))}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          className={CONTROL_BUTTON}
          onClick={e => {
            e.preventDefault();
            dispatch(openSettings(undefined));
          }}
        >
          <FaGear />
          <span>Open Settings</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden p-0 md:max-w-175 lg:max-w-200">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">
          Channel, player and research settings.
        </DialogDescription>
        <SidebarProvider className="min-h-0">
          <Sidebar collapsible="none" className="hidden h-auto self-stretch md:flex">
            <SidebarContent>
              <SidebarGroup>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {SETTINGS_TABS.map(name => {
                      const Icon = TABS[name].icon;
                      return (
                        <SidebarMenuItem key={name}>
                          <SidebarMenuButton
                            className="cursor-pointer"
                            isActive={name === tab}
                            onClick={() => dispatch(setSettingsTab(name))}
                          >
                            <Icon />
                            <span>{name}</span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </SidebarContent>
          </Sidebar>
          <main className="flex h-120 max-h-[85vh] min-w-0 flex-1 flex-col overflow-hidden">
            <header className="flex h-16 shrink-0 items-center gap-2 px-4">
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem className="hidden md:block">Settings</BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden md:block" />
                  <BreadcrumbItem>
                    <BreadcrumbPage>{tab}</BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </header>
            <div className="flex flex-wrap gap-2 px-4 pb-4 md:hidden">
              {SETTINGS_TABS.map(name => {
                const Icon = TABS[name].icon;
                return (
                  <Button
                    key={name}
                    size="sm"
                    variant={name === tab ? 'default' : 'ghost'}
                    className="cursor-pointer"
                    onClick={() => dispatch(setSettingsTab(name))}
                  >
                    <Icon />
                    {name}
                  </Button>
                );
              })}
            </div>
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 md:pt-0">
              {TABS[tab].content()}
            </div>
          </main>
        </SidebarProvider>
      </DialogContent>
    </Dialog>
  );
}
