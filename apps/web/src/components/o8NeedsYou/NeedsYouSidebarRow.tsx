import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { o8NeedsAtom } from "../../state/o8NeedsYou";
import { cn } from "../../lib/utils";
import { defineO8WebFeature } from "../../o8/webFeature";
import { SidebarGroup, useSidebarMobile } from "../ui/sidebar";

/** The way to everything that waits for the owner, and how much that is. */
function NeedsYouSidebarRow() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOpen = useLocation({ select: ({ pathname }) => /^\/needs-you\/?$/.test(pathname) });
  const count = useAtomValue(o8NeedsAtom).length;
  return (
    <SidebarGroup className="shrink-0">
      <button
        type="button"
        aria-current={isOpen ? "page" : undefined}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm font-medium",
          isOpen ? "bg-sidebar-row-active" : "hover:bg-sidebar-row-hover",
        )}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          void navigate({ to: "/needs-you" });
        }}
      >
        <span className="flex w-6 shrink-0 justify-center">
          <InboxIcon aria-hidden className="size-4 text-sidebar-muted-foreground" />
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            count > 0 ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
          )}
        >
          <T>What needs you</T>
        </span>
        {count > 0 ? (
          <span
            role="status"
            aria-label={gt`${{ count }} waiting for you`}
            className="shrink-0 text-xs text-sidebar-foreground tabular-nums"
          >
            {count}
          </span>
        ) : null}
      </button>
    </SidebarGroup>
  );
}

export const NeedsYouWebFeature = defineO8WebFeature({
  id: "needs-you",
  sidebarSection: NeedsYouSidebarRow,
});
