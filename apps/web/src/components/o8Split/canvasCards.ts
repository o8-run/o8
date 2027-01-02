import { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { issueSurfaceId, pullRequestSurfaceId } from "../../rightPanelStore";
import { listPanes } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";

/**
 * Tools on the canvas: the side panel's own web pages, terminals and files, each in a pane. A card
 * keeps the thread it was opened from, whichever thread is the main one.
 */
const STORAGE_KEY = "o8:canvas-cards:v1";
const PREFIX = "card:";
/** Symon keeps one conversation, of no thread, so he has one card and nothing stored about it. */
export const SYMON_PANE = `${PREFIX}symon`;
/** The reviews are every project's, so they too have one card of no thread. */
export const REVIEWS_PANE = `${PREFIX}reviews`;
/** The cards that belong to no thread: there is one of each, and nothing stored about it. */
export const isOwnPane = (id: string) => id === SYMON_PANE || id === REVIEWS_PANE;

const CardTool = Schema.Union([
  /** `url` reopens the page when its tab ended with the app. */
  Schema.Struct({
    kind: Schema.Literal("web"),
    tabId: Schema.String,
    url: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("terminal"), terminalId: Schema.String }),
  /** Without a path, the project's folders. */
  Schema.Struct({
    kind: Schema.Literal("files"),
    path: Schema.NullOr(Schema.String),
    folderTrail: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literals(["changes", "notes", "subagents"]) }),
  /** The code map, at a folder of the project. */
  Schema.Struct({ kind: Schema.Literal("map"), path: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("pull-request"),
    environmentId: Schema.optionalKey(Schema.String),
    projectId: Schema.String,
    host: Schema.optionalKey(Schema.String),
    repository: Schema.String,
    number: Schema.Finite,
    url: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("issue"),
    environmentId: Schema.optionalKey(Schema.String),
    projectId: Schema.String,
    tracker: Schema.String,
    host: Schema.optionalKey(Schema.String),
    scope: Schema.String,
    key: Schema.String,
    url: Schema.optionalKey(Schema.String),
  }),
]);
export type CardTool = typeof CardTool.Type;
/** The tools with a toolbar under their card's header. */
export const TOOLBARS: ReadonlySet<CardTool["kind"] | undefined> = new Set([
  "web",
  "files",
  "changes",
  "map",
] as const);

export const Card = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  tool: CardTool,
});
export type Card = typeof Card.Type;
type Cards = Readonly<Record<string, Card>>;

const decodeStored = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Card)),
);

function readStored(): Cards {
  try {
    const placed = new Set(listPanes(useSplitLayoutStore.getState().root));
    const cards = decodeStored(window.localStorage.getItem(STORAGE_KEY) ?? "");
    return Object.fromEntries(Object.entries(cards).filter(([id]) => placed.has(id)));
  } catch {
    return {};
  }
}

export const useCardStore = create<{ readonly cards: Cards }>(() => ({ cards: readStored() }));

export const newCardPane = () => `${PREFIX}${randomUUID()}`;
export const isCardPane = (id: string) => id.startsWith(PREFIX);
export const cardOf = (id: string): Card | undefined => useCardStore.getState().cards[id];

function setCards(cards: Cards): void {
  useCardStore.setState({ cards });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cards));
  } catch {
    // A full or blocked storage keeps the cards for this session only.
  }
}

export function saveCard(id: string, { environmentId, threadId }: ScopedThreadRef, tool: CardTool) {
  setCards({ ...useCardStore.getState().cards, [id]: { environmentId, threadId, tool } });
}

export function forgetCard(id: string): void {
  const { [id]: _forgotten, ...rest } = useCardStore.getState().cards;
  setCards(rest);
}

export function setCardTool(id: string, tool: CardTool): void {
  const card = cardOf(id);
  if (card) setCards({ ...useCardStore.getState().cards, [id]: { ...card, tool } });
}

/** The card already showing a tool for a thread, so opening it again finds it. */
export function findCard({ environmentId, threadId }: ScopedThreadRef, tool: CardTool) {
  const key = toolKey(tool);
  return Object.entries(useCardStore.getState().cards).find(
    ([, card]) =>
      card.environmentId === environmentId &&
      card.threadId === threadId &&
      toolKey(card.tool) === key,
  )?.[0];
}

function toolKey(tool: CardTool): string {
  switch (tool.kind) {
    case "web":
      return `web:${tool.tabId}`;
    case "terminal":
      return `terminal:${tool.terminalId}`;
    case "files":
      return `files:${tool.path ?? ""}`;
    case "pull-request":
      return pullRequestSurfaceId(tool);
    case "issue":
      return issueSurfaceId(tool);
    default:
      return tool.kind;
  }
}

/** The thread's terminals on the canvas, which its drawer and side panel leave alone. */
export function canvasTerminalIds(
  cards: Cards,
  threadRef: ScopedThreadRef | null,
): ReadonlyArray<string> {
  return Object.values(cards).flatMap(({ environmentId, threadId, tool }) =>
    tool.kind === "terminal" &&
    environmentId === threadRef?.environmentId &&
    threadId === threadRef.threadId
      ? [tool.terminalId]
      : [],
  );
}

export const isTabOnCanvas = (tabId: string) =>
  Object.values(useCardStore.getState().cards).some(
    ({ tool }) => tool.kind === "web" && tool.tabId === tabId,
  );

/** Whether a page takes a browser shortcut: the canvas page in use, or the side panel's own. */
export function takesPreviewActions(tabId: string | null, document: Document): boolean {
  const focused = document.activeElement;
  const used =
    focused?.getAttribute("data-preview-server-tab") ??
    focused?.closest<HTMLElement>("[data-o8-web-card]")?.dataset.o8WebCard;
  return used !== undefined && used !== null && isTabOnCanvas(used)
    ? used === tabId
    : tabId === null || !isTabOnCanvas(tabId);
}
