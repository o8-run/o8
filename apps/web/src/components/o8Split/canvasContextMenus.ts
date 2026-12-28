import { scopedThreadKey } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { ContextMenuItem } from "@oper8/contracts/ipc";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import {
  bringBackClosed,
  closePanes,
  moveCardToPanel,
  putPanesAside,
  sidePanes,
} from "./canvasCardActions";
import { isCardPane, isOwnPane } from "./canvasCards";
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

/** Shows groups of rows at the pointer, and runs the one that is picked. */
async function showRows(event: MouseEvent, groups: ReadonlyArray<ReadonlyArray<Row>>) {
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
  return (event: MouseEvent) => {
    const canvas = event.currentTarget.getBoundingClientRect();
    const at = pointOnCanvas({ x: event.clientX - canvas.x, y: event.clientY - canvas.y });
    const screen = { x: event.clientX, y: event.clientY };
    const mainKey = threadRef === null ? null : scopedThreadKey(threadRef);
    void showRows(event, [
      [
        { label: gt`Add here…`, run: () => openAt({ screen, at }) },
        { label: gt`Write here`, run: () => writeLabel({ at }) },
      ],
      [
        ...((useClosings.getState().closings.at(-1)?.panes.length ?? 0) > 0
          ? [{ label: gt`Bring back closed card`, run: () => void bringBackClosed(mainKey) }]
          : []),
        ...(shownBoxes().length > 0
          ? [
              { label: gt`Show everything`, run: showEverything },
              { label: gt`Tidy up`, run: tidyFreeCanvas },
            ]
          : []),
        ...(shownBoxes().length > 1 ? [{ label: gt`Pick several cards`, run: askToPick }] : []),
        {
          label: gt`Backdrop`,
          children: [
            ...grounds.map(({ ground: value, name }) => ({
              label: name,
              checked: value === ground,
              run: () => setGround(value),
            })),
            { label: gt`Choose a photo…`, run: choosePhotoGround },
          ],
        },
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
        { label: gt`Edit`, run: () => useLabels.setState({ writing: id }) },
        ...(lines > 0 ? [{ label: gt`Remove its lines`, run: () => dropLines(id) }] : []),
      ],
      [{ label: gt`Delete`, run: () => putPanesAside([id]) }],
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
    void showRows(event, [
      [
        {
          label: fills ? gt`Back to its place` : gt`Fill the canvas`,
          run: () => togglePaneExpanded(id),
        },
        ...(free && !fills && id !== MAIN_PANE
          ? [
              {
                label: cornered === id ? gt`Back on the canvas` : gt`Keep in the corner`,
                run: () => toggleCorner(id),
              },
            ]
          : []),
        ...(free && !fills && cornered !== id
          ? [{ label: gt`Write a label`, run: () => writeLabel({ card: id }) }]
          : []),
        ...(isCardPane(id) && !isOwnPane(id)
          ? [{ label: gt`Move to side panel`, run: () => moveCardToPanel(id) }]
          : []),
        ...(itemsOf(id).length > 1 ? [{ label: gt`Spread out`, run: () => spreadStack(id) }] : []),
        ...(isMediaPane(id) && mediaOf(id)?.kind === "image"
          ? [{ label: gt`Use as backdrop`, run: () => void drawOnPhotoOf(id) }]
          : []),
      ],
      [
        { label: gt`Close`, run: () => void closePanes([id]) },
        ...(others.length > 0
          ? [{ label: gt`Close others`, run: () => void closePanes(others) }]
          : []),
      ],
    ]);
  };
}
