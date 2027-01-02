import { SettingsIcon } from "lucide-react";
import { useMessages } from "gt-react";
import { memo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";

import { cn } from "../../lib/utils";
import {
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  type SettingsPath,
} from "../settings/settingsSearch";
import { SETTINGS_SECTION_ICONS } from "../settings/settingsSectionIcons";
import { useHasSecretProvidersEnvironment } from "../settings/useAvailableSettingsSearchItems";
import { useSettingsSectionPrefetch } from "../settings/useSettingsSectionPrefetch";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

/** The settings gear: a click opens Settings, a hover lists every section to jump straight to. */
export const SidebarSettingsMenu = memo(function SidebarSettingsMenu(props: {
  label: string;
  onNavigate: () => void;
  /** A tool server failed to connect; oper8 marks the gear with a dot for it. */
  showWarning?: boolean;
}) {
  const navigate = useNavigate();
  const m = useMessages();
  const preloadSection = useSettingsSectionPrefetch();
  const navGroups = settingsNavGroups(useHasSecretProvidersEnvironment());
  const [open, setOpen] = useState(false);

  const go = (to: "/settings" | SettingsPath) => {
    setOpen(false);
    props.onNavigate();
    void navigate({ to });
  };

  return (
    <SidebarMenuItem className="shrink-0">
      <PreviewCard
        open={open}
        // Closing Settings hands focus back to the gear, which must not open the list again.
        onOpenChange={(next, { reason }) => setOpen(next && reason !== "trigger-focus")}
      >
        <PreviewCardTrigger
          delay={150}
          closeDelay={150}
          render={
            <SidebarMenuButton
              aria-label={props.label}
              className="relative"
              onClick={() => go("/settings")}
              size="icon"
            >
              <SettingsIcon />
              {props.showWarning ? (
                <span
                  aria-hidden
                  className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
                />
              ) : null}
            </SidebarMenuButton>
          }
        />
        <PreviewCardPopup
          align="start"
          className="max-h-(--available-height) w-[26rem] max-w-[calc(100vw-2rem)] overflow-y-auto"
          side="top"
        >
          <nav aria-label={props.label} className="flex flex-col gap-2 p-2">
            {navGroups.map((group, index) => (
              <div
                className={cn("flex flex-col gap-0.5", index > 0 && "border-t pt-2")}
                key={group.heading}
              >
                {group.headingHidden ? null : (
                  <div className="px-2 pb-0.5 text-2xs font-medium text-muted-foreground">
                    {m(group.heading)}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-0.5">
                  {group.paths.map((to) => {
                    const Icon = SETTINGS_SECTION_ICONS[to];
                    return (
                      <button
                        className="flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs outline-hidden hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
                        key={to}
                        onClick={() => go(to)}
                        onFocus={() => preloadSection(to)}
                        onPointerEnter={() => preloadSection(to)}
                        type="button"
                      >
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{m(SETTINGS_NAV_LABELS[to])}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </PreviewCardPopup>
      </PreviewCard>
    </SidebarMenuItem>
  );
});
