import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@oper8/client-runtime/environment";
import type {
  EnvironmentThreadShell,
  ThreadStructureVisibleTurnItem,
} from "@oper8/client-runtime/state/models";
import { isThreadWorking } from "@oper8/client-runtime/state/thread-inbox";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { ThreadId } from "@oper8/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@oper8/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  readThreadShell,
  useQuietThreadShellSelector,
  useQuietThreadVisibleTurnItemsValue,
} from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { placePane } from "./canvasCardActions";
import { fanOut, linkPath } from "./freeCanvas";
import { addCard, areaInView, cardsOn, showCards, shownRects } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE, type Rect, listPanes } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";

/** With none at work, only the last few: a long thread can have started dozens. */
const LATEST = 3;
/** Enough of an agent to follow it, small enough that several stay readable together. */
const CARD = { width: 460, height: 340 };

const agentsAtom = (ref: ScopedThreadRef) => environmentThreadShells.descendantSubagentsAtom(ref);
const NO_AGENTS = Atom.make<ReadonlyArray<OrchestrationV2ThreadShell>>([]);
const hasAny = (agents: ReadonlyArray<OrchestrationV2ThreadShell>) => agents.length > 0;

/** Whether a chat has started agents that a pane can show. */
export const useHasAgents = (threadRef: ScopedThreadRef | null) =>
  useAtomValue(threadRef === null ? NO_AGENTS : agentsAtom(threadRef), hasAny);

/** Shows the agents a chat has at work beside it. False when some did not fit. */
export function showAgents(threadRef: ScopedThreadRef): boolean {
  const { environmentId } = threadRef;
  const all = appAtomRegistry
    .get(agentsAtom(threadRef))
    .map(({ id }) => ({ environmentId, threadId: id }));
  const working = all.filter((ref) => isWorking(readThreadShell(ref)));
  const wanted = (working.length > 0 ? working : all.slice(-LATEST)).map(scopedThreadKey);
  const open = new Set(listPanes(useSplitLayoutStore.getState().root));
  const added = wanted.filter((id) => !open.has(id));
  if (useFreeCanvas.getState().free) {
    const chat =
      useFreeCanvas.getState().boxes[MAIN_PANE] ?? areaInView(useFreeCanvas.getState().view);
    const boxes = fanOut(chat, added.length, CARD, shownRects());
    const fits = added.every((id, index) => addCard(id, { box: boxes[index] }));
    showCards([MAIN_PANE, ...wanted]);
    return fits;
  }
  let head = MAIN_PANE;
  return added.every((id, index) => {
    const top = index % 2 === 0;
    const placed = placePane(id, { beside: head, side: top ? "right" : "bottom" });
    if (top) head = id;
    return placed;
  });
}

/**
 * Lines on the open canvas, under the cards: from each chat to the agents it started, and between
 * chats whose agents wrote to each other.
 */
export function AgentLines(props: { readonly threadRef: ScopedThreadRef | null }) {
  const canvas = useFreeCanvas();
  const root = useSplitLayoutStore((state) => state.root);
  const mainKey = props.threadRef === null ? null : scopedThreadKey(props.threadRef);
  const boxes = new Map(
    cardsOn(canvas, root).map(([id, box]) => [id === MAIN_PANE ? mainKey : id, box] as const),
  );
  const { x, y, zoom } = canvas.view;
  return (
    <svg
      aria-hidden
      data-o8-agent-lines=""
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
    >
      <g style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}>
        {[...boxes].map(([key, box]) => {
          const threadRef = key === null ? null : parseScopedThreadKey(key);
          return threadRef === null ? null : (
            <g key={key}>
              <AgentLine threadRef={threadRef} box={box} boxes={boxes} />
              <MessageLines threadRef={threadRef} boxes={boxes} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

type Boxes = ReadonlyMap<string | null, Rect>;

const startedBy = (shell: EnvironmentThreadShell | null) =>
  shell?.lineage.relationshipToParent === "subagent" ? shell.lineage.parentThreadId : null;
const rootOf = (shell: EnvironmentThreadShell | null) => shell?.lineage.rootThreadId ?? null;
const agentRootOf = (shell: EnvironmentThreadShell | null) =>
  startedBy(shell) === null ? null : rootOf(shell);
const isWorking = (shell: EnvironmentThreadShell | null) =>
  shell !== null && isThreadWorking(shell);

function AgentLine(props: {
  readonly threadRef: ScopedThreadRef;
  readonly box: Rect;
  readonly boxes: Boxes;
}) {
  const { threadRef, box, boxes } = props;
  const parent = useQuietThreadShellSelector(threadRef, startedBy);
  const family = useQuietThreadShellSelector(threadRef, rootOf);
  const working = useQuietThreadShellSelector(threadRef, isWorking);
  if (parent === null) return null;
  // An agent of an agent hangs from the chat itself while the one between them is not here.
  const from = [parent, family]
    .flatMap((threadId) => (threadId === null ? [] : [{ ...threadRef, threadId }]))
    .flatMap((ref) => boxes.get(scopedThreadKey(ref)) ?? [])[0];
  if (!from) return null;
  const { path, end } = linkPath(from, box);
  return (
    <g data-o8-agent-line={working ? "working" : ""}>
      <path d={path} fill="none" vectorEffect="non-scaling-stroke" />
      <circle cx={end.x} cy={end.y} r={5} />
    </g>
  );
}

/** The threads whose agents wrote to this one, as one string so that a new reply changes nothing. */
const sendersTo = (items: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  [
    ...new Set(
      items.flatMap(({ item }) =>
        item.type === "user_message" && item.senderThreadId ? [item.senderThreadId] : [],
      ),
    ),
  ].join("\n");

function MessageLines(props: { readonly threadRef: ScopedThreadRef; readonly boxes: Boxes }) {
  const { threadRef, boxes } = props;
  const senders = useQuietThreadVisibleTurnItemsValue(threadRef, sendersTo);
  return senders
    .split("\n")
    .filter((id) => id !== "" && id !== threadRef.threadId)
    .map((id) => (
      <MessageLine
        key={id}
        from={{ ...threadRef, threadId: ThreadId.make(id) }}
        to={threadRef}
        boxes={boxes}
      />
    ));
}

/** A dashed line with a dot at the chat that was written to; a dot at each end when both wrote. */
function MessageLine(props: {
  readonly from: ScopedThreadRef;
  readonly to: ScopedThreadRef;
  readonly boxes: Boxes;
}) {
  const { from, to, boxes } = props;
  const above = [
    useQuietThreadShellSelector(to, startedBy),
    useQuietThreadShellSelector(to, agentRootOf),
  ];
  const aboveSender = [
    useQuietThreadShellSelector(from, startedBy),
    useQuietThreadShellSelector(from, agentRootOf),
  ];
  const [fromKey, toKey] = [scopedThreadKey(from), scopedThreadKey(to)];
  const [fromBox, toBox] = [boxes.get(fromKey), boxes.get(toKey)];
  // A chat and its own agent already have a line.
  if (!fromBox || !toBox || above.includes(from.threadId) || aboveSender.includes(to.threadId)) {
    return null;
  }
  const { end } = linkPath(fromBox, toBox);
  // Drawn the same way round for both directions, so that their dashes fall on each other.
  const { path } = fromKey < toKey ? linkPath(fromBox, toBox) : linkPath(toBox, fromBox);
  return (
    <g data-o8-agent-line="message">
      <path d={path} fill="none" vectorEffect="non-scaling-stroke" />
      <circle cx={end.x} cy={end.y} r={5} />
    </g>
  );
}
