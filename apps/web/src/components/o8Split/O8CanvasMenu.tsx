import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import {
  BookmarkPlusIcon,
  EyeOffIcon,
  FrameIcon,
  ImageIcon,
  LayoutGridIcon,
  LayoutPanelLeftIcon,
  LayoutTemplateIcon,
  type LucideIcon,
  MessageSquareIcon,
  NetworkIcon,
  PaletteIcon,
  PanelLeftDashedIcon,
  PanelsTopLeftIcon,
  ScanSearchIcon,
  SearchIcon,
  SignpostIcon,
  SquareDashedMousePointerIcon,
  XIcon,
} from "lucide-react";
import { type ComponentProps, type CSSProperties, useRef, useSyncExternalStore } from "react";

import { usePreviewAvailable } from "../../browser/previewRuntime";
import { openCommandPalette } from "../../commandPaletteBus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import {
  CANVAS_EDGES,
  type CanvasEdge,
  o8Look,
  o8LookActive,
  setO8Look,
  subscribeO8Look,
} from "../../o8Look";
import { useQuietThreadShell } from "../../state/entities";
import { SymonMark } from "../o8/O8Wordmark";
import { useHasSymon } from "../symon/hasSymon";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import {
  type PaneSpot,
  addMediaFiles,
  closePanes,
  isCanvasFull,
  openCard,
  openReviews,
  openSymon,
  openWebCard,
  sidePanes,
  startTerminal,
  threadPullRequest,
  tidyCanvas,
} from "./canvasCardActions";
import { showAgents, useHasAgents } from "./canvasAgents";
import { type TourTopic, openFreeCanvasWithTour, startCanvasTour } from "./canvasTour";
import { useEdgeNames } from "./canvasEdge";
import { choosePhotoGround, setGround, useGround, useGrounds } from "./canvasGround";
import { CARD_ICONS, useCardNames } from "./cardNames";
import { bringChatBack, closeFreeCanvas, putChatAway } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { listPanes } from "./splitLayout";
import { useOpenLayout } from "./layoutActions";
import { askToPick } from "./pickedCards";
import { showLayoutsDialog, useSavedLayouts } from "./savedLayouts";
import { useSplitLayoutStore } from "./splitLayoutStore";

const SWATCH = { "--o8-cell": "6px" } as CSSProperties;
const KINDS = [
  "web",
  "terminal",
  "files",
  "changes",
  "notes",
  "subagents",
  "map",
  "pull-request",
] as const satisfies ReadonlyArray<TourTopic>;

export const openCardFinder = () => openCommandPalette({ open: "canvas-cards" });

/** What the canvas can open, for the header's menu and the command palette. A new chat has no tools of its own yet. */
export function useCanvasTools(threadRef: ScopedThreadRef | null) {
  const gt = useGT();
  const names = useCardNames();
  const hasSymon = useHasSymon();
  const pages = usePreviewAvailable(threadRef?.environmentId ?? null);
  const pullRequest = threadPullRequest(useQuietThreadShell(threadRef));
  const add = async (kind: (typeof KINDS)[number], spot: PaneSpot | null) => {
    if (!threadRef) return;
    if (isCanvasFull()) {
      toastManager.add({ type: "error", title: gt`The workspace is full` });
      return;
    }
    if (kind === "web") {
      if ((await openWebCard(threadRef, undefined, spot)) === null)
        toastManager.add({ type: "error", title: gt`Could not open a web page` });
      return;
    }
    if (kind === "pull-request") {
      if (pullRequest) openCard(threadRef, pullRequest, spot);
      return;
    }
    if (kind === "terminal") {
      startTerminal(threadRef, spot);
      return;
    }
    openCard(
      threadRef,
      kind === "files" ? { kind, path: null } : kind === "map" ? { kind, path: "" } : { kind },
      spot,
    );
  };
  const addOwn = (open: typeof openSymon, spot: PaneSpot | null) => {
    if (!open(spot)) toastManager.add({ type: "error", title: gt`The workspace is full` });
  };
  const tools = KINDS.filter(
    (kind) =>
      threadRef !== null &&
      (kind === "web" ? pages : kind !== "pull-request" || pullRequest !== null),
  ).map((kind) => ({
    kind,
    name: names[kind],
    Icon: CARD_ICONS[kind],
    add: (spot: PaneSpot | null = null) => void add(kind, spot),
  }));
  const symon = {
    kind: "symon",
    name: gt`Symon`,
    Icon: SymonMark,
    add: (spot: PaneSpot | null = null) => addOwn(openSymon, spot),
  } as const;
  const reviews = {
    kind: "reviews",
    name: gt`Reviews`,
    Icon: ScanSearchIcon,
    add: (spot: PaneSpot | null = null) => addOwn(openReviews, spot),
  } as const;
  return hasSymon ? [...tools, reviews, symon] : [...tools, reviews];
}

interface LayoutRow {
  readonly key: TourTopic;
  readonly name: string;
  readonly Icon: LucideIcon;
  readonly run: () => void;
}

/** The ways to change between tiled panes and the open canvas, to clear the chat off it, and its tour. */
export function useCanvasLayouts(threadRef: ScopedThreadRef | null): ReadonlyArray<LayoutRow> {
  const gt = useGT();
  const free = useFreeCanvas((state) => state.free);
  const away = useFreeCanvas((state) => state.away);
  const hasAgents = useHasAgents(threadRef);
  const agents: LayoutRow = {
    key: "agents",
    name: gt`Show its agents`,
    Icon: NetworkIcon,
    run: () => {
      if (threadRef && !showAgents(threadRef))
        toastManager.add({ type: "error", title: gt`The workspace is full` });
    },
  };
  const shown: ReadonlyArray<LayoutRow> = [
    ...(hasAgents ? [agents] : []),
    { key: "tour", name: gt`Take the canvas tour`, Icon: SignpostIcon, run: startCanvasTour },
  ];
  if (!free)
    return [
      { key: "free", name: gt`Free canvas`, Icon: FrameIcon, run: openFreeCanvasWithTour },
      ...shown,
    ];
  return [
    { key: "tiled", name: gt`Tile everything`, Icon: PanelsTopLeftIcon, run: closeFreeCanvas },
    away
      ? { key: "back", name: gt`Bring the chat back`, Icon: MessageSquareIcon, run: bringChatBack }
      : {
          key: "away",
          name: gt`Put the chat away`,
          Icon: EyeOffIcon,
          run: () => putChatAway(threadRef),
        },
    ...shown,
  ];
}

/** Layouts kept under a name, and the way to keep this one. */
export function useSavedLayoutItems(threadRef: ScopedThreadRef | null) {
  const gt = useGT();
  const openLayout = useOpenLayout();
  const saved = useSavedLayouts((state) => state.layouts).map((layout) => ({
    key: layout.id,
    name: layout.name,
    Icon: LayoutTemplateIcon,
    run: () => void openLayout(layout, threadRef),
  }));
  const keep = {
    key: "save",
    name: gt`Save this layout…`,
    Icon: BookmarkPlusIcon,
    run: () => showLayoutsDialog(true),
  };
  return { saved, keep };
}

function SavedLayoutRows(props: { readonly threadRef: ScopedThreadRef | null }) {
  const { saved, keep } = useSavedLayoutItems(props.threadRef);
  return [...saved, keep].map(({ key, name, Icon, run }) => (
    <MenuItem key={key} onClick={run}>
      <Icon />
      {name}
    </MenuItem>
  ));
}

/** What the canvas is drawn on, each with a small piece of it, and the way to use a photo. */
function GroundRows() {
  const gt = useGT();
  const ground = useGround((state) => state.ground);
  return (
    <>
      <MenuRadioGroup aria-label={gt`Backdrop`} value={ground} onValueChange={setGround}>
        {useGrounds().map(({ ground: value, name }) => (
          <MenuRadioItem key={value} value={value}>
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                data-o8-ground={value}
                className="h-5 w-8 shrink-0 rounded-sm border"
                style={SWATCH}
              />
              {name}
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem onClick={choosePhotoGround}>
        <ImageIcon />
        {gt`Choose a photo…`}
      </MenuItem>
    </>
  );
}

function EdgeRows() {
  const gt = useGT();
  const names = useEdgeNames();
  const { edge } = useSyncExternalStore(subscribeO8Look, o8Look, o8Look);
  return (
    <MenuRadioGroup
      aria-label={gt`Left edge`}
      value={edge}
      onValueChange={(value: CanvasEdge) => setO8Look({ edge: value })}
    >
      {CANVAS_EDGES.map((name) => (
        <MenuRadioItem key={name} value={name}>
          <span className="flex items-center gap-2">
            {names[name]}
            <MenuRadioItemIndicator />
          </span>
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
}

/** Asks for photos and videos to put on the canvas. `input` has to be rendered. */
export function useCanvasFilePicker() {
  const gt = useGT();
  const filesRef = useRef<HTMLInputElement>(null);
  const spotRef = useRef<PaneSpot | null>(null);
  return {
    pick: (spot: PaneSpot | null = null) => {
      spotRef.current = spot;
      filesRef.current?.click();
    },
    input: (
      <input
        ref={filesRef}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        aria-label={gt`Photo or video`}
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          void addMediaFiles(files, spotRef.current);
        }}
      />
    ),
  };
}

/** A row that arranges the canvas, and where the tour speaks of it. */
function ArrangeRow({
  topic,
  ...props
}: ComponentProps<typeof MenuItem> & { readonly topic: TourTopic }) {
  return <MenuItem data-o8-topic={topic} {...props} />;
}

/** What arranges the canvas, whether tiled or open, as menu rows. */
export function ArrangeRows({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  // The chat's own × puts it away.
  const layouts = useCanvasLayouts(threadRef).filter(({ key }) => key !== "away");
  const free = useFreeCanvas((state) => state.free);
  const count = useSplitLayoutStore((state) => listPanes(state.root).length);
  return (
    <>
      <ArrangeRow topic="tidy" disabled={count < (free ? 2 : 3)} onClick={tidyCanvas}>
        <LayoutGridIcon />
        {gt`Tidy up`}
      </ArrangeRow>
      {free ? (
        <ArrangeRow topic="pick" disabled={count < 2} onClick={askToPick}>
          <SquareDashedMousePointerIcon />
          {gt`Pick several cards`}
          <span className="ml-auto pl-4 text-muted-foreground text-xs">{gt`⇧ drag`}</span>
        </ArrangeRow>
      ) : null}
      <ArrangeRow topic="find" disabled={count < 2} onClick={openCardFinder}>
        <SearchIcon />
        {gt`Go to card`}
      </ArrangeRow>
      <MenuSeparator />
      <MenuSub>
        <MenuSubTrigger>
          <LayoutTemplateIcon />
          {gt`Saved layouts`}
        </MenuSubTrigger>
        <MenuSubPopup>
          <SavedLayoutRows threadRef={threadRef} />
        </MenuSubPopup>
      </MenuSub>
      <MenuSub>
        <MenuSubTrigger>
          <PaletteIcon />
          {gt`Backdrop`}
        </MenuSubTrigger>
        <MenuSubPopup>
          <GroundRows />
        </MenuSubPopup>
      </MenuSub>
      {free && o8LookActive() ? (
        <MenuSub>
          <MenuSubTrigger>
            <PanelLeftDashedIcon />
            {gt`Left edge`}
          </MenuSubTrigger>
          <MenuSubPopup>
            <EdgeRows />
          </MenuSubPopup>
        </MenuSub>
      ) : null}
      <MenuSeparator />
      {layouts.map(({ key, name, Icon, run }) => (
        <ArrangeRow key={key} topic={key} onClick={run}>
          <Icon />
          {name}
        </ArrangeRow>
      ))}
      <ArrangeRow
        topic="close-beside"
        disabled={count < 2}
        onClick={() => void closePanes(sidePanes())}
      >
        <XIcon />
        {gt`Close everything beside the chat`}
      </ArrangeRow>
    </>
  );
}

/** Adds tools, photos and videos beside the chat, and arranges what is there. The open canvas has its own bar. */
export function O8CanvasMenu(props: { readonly threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const tools = useCanvasTools(props.threadRef);
  const files = useCanvasFilePicker();
  const free = useFreeCanvas((state) => state.free);
  const inMainWindow = useOwnerWindow() === window;
  if (!inMainWindow || free) return null;
  return (
    <>
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Add to canvas`}
                  className="shrink-0 max-md:hidden [-webkit-app-region:no-drag]"
                />
              }
            >
              <LayoutPanelLeftIcon className="size-4" />
            </MenuTrigger>
          }
          label={gt`Add to canvas`}
          side="bottom"
        />
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>{gt`Add to canvas`}</MenuGroupLabel>
            {tools.map(({ kind, name, Icon, add }) => (
              <MenuItem key={kind} onClick={() => add()}>
                <Icon />
                {name}
              </MenuItem>
            ))}
            <MenuItem onClick={() => files.pick()}>
              <ImageIcon />
              {gt`Photo or video`}
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <ArrangeRows threadRef={props.threadRef} />
        </MenuPopup>
      </Menu>
      {files.input}
    </>
  );
}
