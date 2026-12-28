import { useGT } from "gt-react";
import { LayoutGridIcon, XIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../ui/button";
import { isEditableFocused } from "../../lib/editableFocus";
import { closePanes, putPanesAside } from "./canvasCardActions";
import { isLabel, labelBox, labelsOf } from "./canvasLabels";
import { boundsOf, toScreen } from "./freeCanvas";
import { cardsOn } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { canvasSize } from "./mediaPlacement";
import { dropPicked, tidyPicked, usePickBox, usePicked } from "./pickedCards";
import { useSplitLayoutStore } from "./splitLayoutStore";

/** About as wide as it gets, to keep it on screen. */
const BAR = { width: 250, height: 36, gap: 10 };

/** The box while it is drawn, and what can be done with the cards it picked. */
export function O8PickedCards() {
  const { ids, drawn, asked } = usePicked();
  const view = useFreeCanvas((state) => state.view);
  const box = usePickBox();
  const active = asked || ids.length > 0;

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Escape has to work wherever the focus is while cards are picked
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableFocused(event.target)) return;
      const { ids: picked } = usePicked.getState();
      const erases = ["Backspace", "Delete"].includes(event.key) && picked.every(isLabel);
      if (event.key !== "Escape" && !erases) return;
      event.preventDefault();
      if (erases) putPanesAside(picked);
      dropPicked();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  const at = drawn && toScreen(view, drawn);
  return (
    <>
      {asked ? (
        <div className="absolute inset-0 z-40 cursor-crosshair touch-none" {...box} />
      ) : null}
      {at ? (
        <div
          aria-hidden
          className="pointer-events-none absolute z-40 rounded-sm border border-primary bg-primary/10"
          style={{ left: at.x, top: at.y, width: at.w, height: at.h }}
        />
      ) : ids.length > 1 ? (
        <PickedBar ids={ids} />
      ) : null}
    </>
  );
}

function PickedBar({ ids }: { readonly ids: ReadonlyArray<string> }) {
  const gt = useGT();
  const canvas = useFreeCanvas();
  const root = useSplitLayoutStore((state) => state.root);
  const cards = cardsOn(canvas, root).filter(([id]) => ids.includes(id));
  const labels = Object.entries(labelsOf(canvas)).filter(([id]) => ids.includes(id));
  const count = cards.length + labels.length;
  const bounds = boundsOf([
    ...cards.map(([, box]) => box),
    ...labels.map(([id, label]) => labelBox(id, label)),
  ]);
  if (!bounds || count < 2) return null;
  const { x, y, w } = toScreen(canvas.view, bounds);
  const { width, height } = canvasSize();
  const within = (value: number, most: number) => Math.max(8, Math.min(most, value));
  return (
    <div
      role="toolbar"
      aria-label={gt`Picked cards`}
      data-o8-chrome=""
      className="absolute z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border bg-popover py-1 pr-1 pl-3 text-popover-foreground text-sm shadow-md [-webkit-app-region:no-drag]"
      style={{
        left: within(x + w / 2 - BAR.width / 2, width - BAR.width - 8) + BAR.width / 2,
        top: within(y - BAR.height - BAR.gap, height - BAR.height - 8),
        height: BAR.height,
      }}
    >
      <span className="mr-1.5 whitespace-nowrap text-muted-foreground tabular-nums">
        {gt`${{ count }} picked`}
      </span>
      <Button variant="ghost" size="xs" onClick={tidyPicked}>
        <LayoutGridIcon />
        {gt`Tidy up`}
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => {
          dropPicked();
          void closePanes([...cards, ...labels].map(([id]) => id));
        }}
      >
        <XIcon />
        {gt`Close`}
      </Button>
    </div>
  );
}
