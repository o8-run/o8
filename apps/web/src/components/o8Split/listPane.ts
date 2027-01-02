import { parseScopedThreadKey } from "@oper8/client-runtime/environment";
import * as Schema from "effect/Schema";

import { readThreadShell } from "../../state/entities";
import { followMain, paneLimit } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { MAIN_ONLY, MAIN_PANE, dropPane, listPanes, mapPanes, removePane } from "./splitLayout";
import { setSplitLayout, useSplitLayoutStore } from "./splitLayoutStore";

const STORAGE_KEY = "o8:list-pane:v1";

const Stored = Schema.Struct({
  /**
   * The one pane a chat picked in the list opens into, so every other chat stays where it was put.
   * Null once that pane is closed: on the open canvas the next chat then gets a card of its own.
   */
  pane: Schema.NullOr(Schema.String),
  /** The chat in the main pane, or null for a new one. */
  main: Schema.NullOr(Schema.String),
});
const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(Stored));

let listPane: typeof Stored.Type = { pane: MAIN_PANE, main: null };
try {
  listPane = decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "");
} catch {
  // Nothing stored yet: the main pane is the list's own.
}

function keep(change: Partial<typeof Stored.Type>): void {
  listPane = { ...listPane, ...change };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(listPane));
  } catch {
    // A full or blocked storage keeps it for this session only.
  }
}

useSplitLayoutStore.subscribe(({ root }) => {
  const { pane } = listPane;
  if (pane !== null && !listPanes(root).includes(pane)) keep({ pane: null });
});

/** The next chat picked in the list takes the place of the one in the main pane. */
export const listOpensInMain = () => keep({ pane: MAIN_PANE });

/** The chat in the main pane is closed: it gets no card when the next one opens. */
export const dropMainChat = () => keep({ main: null });

/** A chat that was closed, archived or deleted is not put back beside the next one. */
function staysOpen(key: string | null): key is string {
  const { free, away } = useFreeCanvas.getState();
  const ref = key === null || (free && away) ? null : parseScopedThreadKey(key);
  return ref !== null && readThreadShell(ref)?.archivedAt === null;
}

/**
 * Moves the main pane to where the chat that is now open belongs: its own pane if it has one, else
 * the list's. The chat that was open keeps its pane, unless the new one takes it.
 */
export function openInMain(next: string | null): void {
  const { pane, main } = listPane;
  const { root } = useSplitLayoutStore.getState();
  const panes = listPanes(root);
  const own = next !== null && panes.includes(next);
  if (next === main && !own) return;
  const left = main !== next && staysOpen(main) ? main : null;
  const apart = left !== null && useFreeCanvas.getState().free && panes.length < paneLimit();
  const from = own ? next : (pane ?? (apart ? null : MAIN_PANE));
  keep({
    main: next,
    pane: !own || pane === next ? MAIN_PANE : pane === MAIN_PANE ? left : pane,
  });
  if (from === MAIN_PANE) return;
  followMain(from, left);
  const rest = left === null ? removePane(root, MAIN_PANE) : root;
  const moved = mapPanes(rest ?? MAIN_ONLY, (id) =>
    id === from ? MAIN_PANE : id === MAIN_PANE ? (left ?? id) : id,
  );
  // Without a place of its own yet, the main pane gets one as soon as the layout has it.
  setSplitLayout(
    from === null && left !== null ? dropPane(moved, MAIN_PANE, left, "right", paneLimit()) : moved,
  );
}
