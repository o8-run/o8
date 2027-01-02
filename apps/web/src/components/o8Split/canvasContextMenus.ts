import { scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { ContextMenuItem } from "@oper8/contracts/ipc";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { CANVAS_EDGES, o8Look, o8LookActive, setO8Look } from "../../o8Look";
import {
  bringBackClosed,
  canMoveToPanel,
  closePanes,
  moveCardToPanel,
  putPanesAside,
  sidePanes,
} from "./canvasCardActions";
import { cardOf } from "./canvasCards";
import { useEdgeNames } from "./canvasEdge";
import { type TourTopic, startCanvasTour } from "./canvasTour";
import { choosePhotoGround, drawOnPhoto, setGround, useGround, useGrounds } from "./canvasGround";
import { dropLines, labelsOf, useLabels } from "./canvasLabels";
import { isMediaPane, mediaOf, readMediaFile } from "./canvasMedia";
import { useClosings } from "./closedPanes";
import {
  pointOnCanvas,
  showEverything,
  shownBoxes,
  tidyFreeCanvas,
  toggleCorner,
  writeLabel,
} from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { itemsOf } from "./mediaStacks";
import type { OpenerSpot } from "./canvasOpener";
import { askToPick } from "./pickedCards";
import { MAIN_PANE } from "./splitLayout";
import { togglePaneExpanded, useSplitLayoutStore } from "./splitLayoutStore";
import { spreadStack } from "./stackActions";

interface Row {
  readonly label: string;
  readonly run?: () => void;
  readonly checked?: boolean;
  readonly children?: ReadonlyArray<Row>;
}

/** A row of a menu itself. Its topic is where the tour speaks of it. */
interface TopRow extends Row {
  readonly topic: TourTopic;
}

const row = (topic: TourTopic, label: string, run?: () => void): TopRow => ({
  topic,
  label,
  ...(run ? { run } : {}),
});

/** Shows groups of rows at the pointer, and runs the one that is picked. */
async function showRows(event: MouseEvent, groups: ReadonlyArray<ReadonlyArray<TopRow>>) {
  event.preventDefault();
  const runs: Array<(() => void) | undefined> = [];
  const itemOf = (row: Row, separatorBefore: boolean): ContextMenuItem => ({
    id: String(runs.push(row.run) - 1),
    label: row.label,
    separatorBefore,
    ...(row.checked === undefined ? {} : { checked: row.checked }),
    ...(row.children ? { children: row.children.map((child) => itemOf(child, false)) } : {}),
  });
  const items = groups
    .filter((rows) => rows.length > 0)
    .flatMap((rows, group) => rows.map((row, index) => itemOf(row, group > 0 && index === 0)));
  const at = { x: event.clientX, y: event.clientY };
  const picked = await readLocalApi()?.contextMenu.show(items, at, contextMenuSourceOf(event));
  if (picked) runs[Number(picked)]?.();
}

/** The open canvas's own menu. What it adds goes where it was opened. */
export function useCanvasContextMenu(
  threadRef: ScopedThreadRef | null,
  openAt: (spot: OpenerSpot) => void,
) {
  const gt = useGT();
  const ground = useGround((state) => state.ground);
  const grounds = useGrounds();
  const edges = useEdgeNames();
  return (event: MouseEvent) => {
    const canvas = event.currentTarget.getBoundingClientRect();
    const at = pointOnCanvas({ x: event.clientX - canvas.x, y: event.clientY - canvas.y });
    const screen = { x: event.clientX, y: event.clientY };
    const mainKey = threadRef === null ? null : scopedThreadKey(threadRef);
    void showRows(event, [
      [
        row("add-here", gt`Add here…`, () => openAt({ screen, at })),
        row("text", gt`Write here`, () => writeLabel({ at })),
      ],
      [
        ...((useClosings.getState().closings.at(-1)?.panes.length ?? 0) > 0
          ? [row("bring-back", gt`Bring back closed card`, () => void bringBackClosed(mainKey))]
          : []),
        ...(shownBoxes().length > 0
          ? [
              row("show-everything", gt`Show everything`, showEverything),
              row("tidy", gt`Tidy up`, tidyFreeCanvas),
            ]
          : []),
        ...(shownBoxes().length > 1 ? [row("pick", gt`Pick several cards`, askToPick)] : []),
        {
          ...row("backdrop", gt`Backdrop`),
          children: [
            ...grounds.map(({ ground: value, name }) => ({
              label: name,
              checked: value === ground,
              run: () => setGround(value),
            })),
            { label: gt`Choose a photo…`, run: choosePhotoGround },
          ],
        },
        ...(o8LookActive()
          ? [
              {
                ...row("edge", gt`Left edge`),
                children: CANVAS_EDGES.map((edge) => ({
                  label: edges[edge],
                  checked: edge === o8Look().edge,
                  run: () => setO8Look({ edge }),
                })),
              },
            ]
          : []),
        row("tour", gt`Take the canvas tour`, startCanvasTour),
      ],
    ]);
  };
}

/** The menu of a label on the open canvas. */
export function useLabelContextMenu() {
  const gt = useGT();
  return (event: MouseEvent, id: string) => {
    const lines = labelsOf(useFreeCanvas.getState())[id]?.to.length ?? 0;
    void showRows(event, [
      [
        row("text", gt`Edit`, () => useLabels.setState({ writing: id })),
        ...(lines > 0 ? [row("text", gt`Remove its lines`, () => dropLines(id))] : []),
      ],
      [row("text", gt`Delete`, () => putPanesAside([id]))],
    ]);
  };
}

async function drawOnPhotoOf(id: string) {
  const file = await readMediaFile(itemsOf(id)[0] ?? id);
  if (file) await drawOnPhoto(file);
}

/** A card's own menu, on its header or, for a photo, anywhere on it. */
export function usePaneContextMenu() {
  const gt = useGT();
  return (event: MouseEvent, id: string) => {
    const others = sidePanes().filter((other) => other !== id);
    const { free, cornered } = useFreeCanvas.getState();
    const fills = useSplitLayoutStore.getState().expanded === id;
    const card = cardOf(id);
    void showRows(event, [
      [
        row("fill", fills ? gt`Back to its place` : gt`Fill the canvas`, () =>
          togglePaneExpanded(id),
        ),
        ...(free && !fills && id !== MAIN_PANE
          ? [
              row("corner", cornered === id ? gt`Back on the canvas` : gt`Keep in the corner`, () =>
                toggleCorner(id),
              ),
            ]
          : []),
        ...(free && !fills && cornered !== id
          ? [row("label", gt`Write a label`, () => writeLabel({ card: id }))]
          : []),
        ...(card && canMoveToPanel(card.tool)
          ? [row("side-panel", gt`Move to side panel`, () => moveCardToPanel(id))]
          : []),
        ...(itemsOf(id).length > 1 ? [row("spread", gt`Spread out`, () => spreadStack(id))] : []),
        ...(isMediaPane(id) && mediaOf(id)?.kind === "image"
          ? [row("use-as-backdrop", gt`Use as backdrop`, () => void drawOnPhotoOf(id))]
          : []),
      ],
      [
        row("close", gt`Close`, () => void closePanes([id])),
        ...(others.length > 0
          ? [row("close", gt`Close others`, () => void closePanes(others))]
          : []),
      ],
    ]);
  };
}
