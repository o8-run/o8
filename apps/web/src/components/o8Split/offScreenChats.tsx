import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { TopStatusIcon, resolveSidebarThreadStatus } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { isCardPane } from "./canvasCards";
import { isMediaPane } from "./canvasMedia";
import { type Edge, edgePast } from "./freeCanvas";
import { cardsOn, goToCard } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import { MAIN_PANE } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";

const EDGES: Readonly<Record<Edge, string>> = {
  // Clear of the dock.
  left: "inset-y-14 left-14 flex-col items-start justify-center",
  right: "inset-y-14 right-2 flex-col items-end justify-center",
  top: "inset-x-14 top-2 items-start justify-center",
  bottom: "inset-x-14 bottom-2 items-end justify-center",
};
const isChat = (id: string) => !isMediaPane(id) && !isCardPane(id);

/**
 * At each edge of the open canvas, the chats past it that have something to say: they need the
 * person, are at work, or have finished. Each goes to its chat.
 */
export function OffScreenChats({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const root = useSplitLayoutStore((state) => state.root);
  // One string, so that moving the view draws these again only when a chat goes past an edge.
  const past = useFreeCanvas((canvas) => {
    const area = canvasSize();
    return cardsOn(canvas, root)
      .filter(([id]) => isChat(id))
      .toSorted(([, a], [, b]) => a.x + a.y - b.x - b.y)
      .flatMap(([id, box]) => {
        const edge = edgePast(canvas.view, box, area);
        return edge === null ? [] : [`${edge} ${id}`];
      })
      .join("\n");
  });
  const chats = past.split("\n").flatMap((entry) => {
    const [edge, id = ""] = entry.split(" ");
    const ref = id === MAIN_PANE ? threadRef : parseScopedThreadKey(id);
    return ref === null ? [] : [{ edge, id, ref }];
  });
  return (Object.keys(EDGES) as ReadonlyArray<Edge>).map((edge) => (
    <div key={edge} className={cn("pointer-events-none absolute z-40 flex gap-1", EDGES[edge])}>
      {chats
        .filter((chat) => chat.edge === edge)
        .map(({ id, ref }) => (
          <Marker key={id} id={id} threadRef={ref} />
        ))}
    </div>
  ));
}

function Marker(props: { readonly id: string; readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const shell = useQuietThreadShell(props.threadRef);
  const key = scopedThreadKey(props.threadRef);
  const visitedHere = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  if (shell === null) return null;
  const visitedAt = resolveThreadLastVisitedAt(shell.lastVisitedAt, visitedHere);
  const { topStatus: status } = resolveSidebarThreadStatus(shell, visitedAt, null, gt);
  if (status === null || status.icon === "connection") return null;
  const title = shell.title.trim() || gt`Thread`;
  return (
    <div
      data-o8-chrome=""
      className="pointer-events-auto rounded-lg border bg-popover text-popover-foreground shadow-md [-webkit-app-region:no-drag]"
    >
      <Button variant="ghost" size="xs" onClick={() => goToCard(props.id)}>
        <TopStatusIcon icon={status.icon} className={status.className} />
        <span className="max-w-40 truncate" dir={textDirection(title)}>
          {title}
        </span>
        <span className={status.className}>{status.label}</span>
      </Button>
    </div>
  );
}
