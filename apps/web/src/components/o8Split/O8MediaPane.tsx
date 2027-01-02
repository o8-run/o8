import { T, useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, UngroupIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useMedia, useMediaItem } from "./canvasMedia";
import { useStackDrop, useStacks } from "./mediaStacks";
import { PaneButtons, WINDOW_CONTROLS_INSET_CLASS } from "./O8SplitPane";
import { togglePaneExpanded } from "./splitLayoutStore";
import { spreadStack, turnStack } from "./stackActions";
import { type PaneDrag, usePaneDrag } from "./usePaneDrag";

/** As large as its pane allows, in its own shape, so its corners and edges are the photo's own. */
const wholeStyle = (aspect: number): CSSProperties => ({
  aspectRatio: aspect,
  width: `min(100cqw, calc(100cqh * ${aspect}))`,
});

/** A photo or video beside the threads, whole and never cropped, with the canvas behind it. */
export function O8MediaPane(props: {
  readonly id: string;
  readonly topLeft: boolean;
  readonly topRight: boolean;
  readonly drag: PaneDrag;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const media = useMedia(props.id);
  const name = media?.name ?? "";
  const items = useStacks((state) => state.stacks[props.id]);
  const drop = useStackDrop((state) =>
    state.held === props.id ? "held" : state.onto === props.id ? "onto" : null,
  );
  return (
    <section
      data-o8-handle=""
      data-o8-stack={items ? "" : undefined}
      data-o8-stack-drop={drop ?? undefined}
      aria-label={name || gt`Photo or video`}
      className="flex min-h-0 min-w-0 flex-1 cursor-grab touch-none flex-col select-none active:cursor-grabbing"
      onDoubleClick={(event) => {
        if (!(event.target as Element).closest("button, video")) togglePaneExpanded(props.id);
      }}
      {...usePaneDrag(props.drag)}
    >
      <header
        data-o8-media-header=""
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 pr-2 pl-(--workspace-gutter-start)",
          props.topLeft && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          props.topRight && WINDOW_CONTROLS_INSET_CLASS,
        )}
      >
        <h2
          className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground"
          dir={textDirection(name)}
        >
          {name}
        </h2>
        {items ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`Spread out`}
                className="[-webkit-app-region:no-drag]"
                onClick={() => spreadStack(props.id)}
              >
                <UngroupIcon />
              </Button>
            }
            label={gt`Spread out`}
            side="bottom"
          />
        ) : null}
        <PaneButtons id={props.id} onClose={props.onClose} />
      </header>
      <div data-o8-media-body="" className="relative m-2 mt-0 min-h-0 flex-1 @container-size">
        {items
          ?.slice(1)
          .toReversed()
          .map((item, index, rest) => (
            <PhotoBehind
              key={item}
              id={item}
              depth={rest.length - index}
              aspect={media?.aspect ?? 1}
            />
          ))}
        {media === null ? (
          <p className="p-3 text-xs text-muted-foreground">
            <T>This file is no longer here.</T>
          </p>
        ) : media === undefined ? null : media.kind === "video" ? (
          <video
            src={media.src}
            controls
            playsInline
            preload="metadata"
            className="absolute inset-0 m-auto cursor-default rounded-o8-card"
            style={wholeStyle(media.aspect)}
          />
        ) : (
          <img
            src={media.src}
            alt={name}
            draggable={false}
            className="absolute inset-0 m-auto rounded-o8-card"
            style={wholeStyle(media.aspect)}
          />
        )}
        {items && media ? (
          <StackControls id={props.id} count={items.length} aspect={media.aspect} />
        ) : null}
        {drop === "held" ? (
          <p className="absolute inset-x-0 bottom-3 mx-auto w-fit rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground">
            {gt`Drop to stack`}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** The edges of a stack's next two photos. The others are only read, so their names can be found. */
function PhotoBehind(props: {
  readonly id: string;
  readonly depth: number;
  readonly aspect: number;
}) {
  const media = useMediaItem(props.id);
  if (props.depth > 2) return null;
  const className = cn(
    "absolute inset-0 m-auto rounded-o8-card bg-muted object-cover brightness-75",
    props.depth === 1 ? "translate-x-1 rotate-2" : "-translate-x-1 -rotate-3",
  );
  const style = wholeStyle(props.aspect);
  return media?.kind === "image" ? (
    <img src={media.src} alt="" draggable={false} className={className} style={style} />
  ) : (
    <div aria-hidden className={className} style={style} />
  );
}

function StackControls(props: {
  readonly id: string;
  readonly count: number;
  readonly aspect: number;
}) {
  const gt = useGT();
  const turns = [
    { label: gt`Previous photo`, Icon: ChevronLeftIcon, by: -1 },
    { label: gt`Next photo`, Icon: ChevronRightIcon, by: 1 },
  ] as const;
  return (
    <div
      className="pointer-events-none absolute inset-0 m-auto flex items-center justify-between p-2"
      style={wholeStyle(props.aspect)}
    >
      {turns.map(({ label, Icon, by }) => (
        <span
          key={by}
          data-o8-stack-turn=""
          className="pointer-events-auto rounded-full bg-background/80"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            onClick={() => turnStack(props.id, by)}
          >
            <Icon />
          </Button>
        </span>
      ))}
      <span
        data-o8-stack-count=""
        className="absolute top-2 right-2 rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium tabular-nums"
      >
        {props.count}
      </span>
    </div>
  );
}
