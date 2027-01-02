import type { MapBox, MapShift } from "@oper8/client-runtime/state/o8-code-map-layout";
import type { CSSProperties } from "react";

/** The map lies on a table: to the right goes up a little, and down leans to the right. */
const [A, B, C, D] = [0.9925, -0.1219, 0.1419, 0.9495];
const SIZE = A * D - B * C;

export const TILT = `matrix(${A}, ${B}, ${C}, ${D}, 0, 0)`;
/** Turns something that lies on the table to face the reader, so words stay level and sharp. */
export const UPRIGHT = `matrix(${D / SIZE}, ${-B / SIZE}, ${-C / SIZE}, ${A / SIZE}, 0, 0)`;

export const toScreen = ({ x, y }: MapShift): MapShift => ({ x: A * x + C * y, y: B * x + D * y });
export const toTable = ({ x, y }: MapShift): MapShift => ({
  x: (D * x - C * y) / SIZE,
  y: (A * y - B * x) / SIZE,
});

/** The upright box around something that lies on the table. */
export function seenBox({ x, y, w, h }: MapBox): MapBox {
  const corner = toScreen({ x, y });
  return { x: corner.x, y: corner.y + B * w, w: A * w + C * h, h: D * h - B * w };
}

/** The width over height to lay the map out in, so that slanted it fills a card of this shape. */
export const tableShape = (shape: number): number =>
  Math.max(0.3, (D * shape - C) / Math.max(0.2, A + B * shape));

/** How long an upright line of this height can be on a block without leaving it. */
export const levelRoom = ({ w, h }: Pick<MapBox, "w" | "h">, high: number): number =>
  Math.min((w * SIZE - C * high) / D, (h * SIZE - A * high) / -B);

const DOWN = toTable({ x: 0, y: 1 });
const STEPS = 8;

/**
 * A block stands `--o8-tall` over the table. Its face is moved up by that much, and its walls are
 * the same shape drawn again and again on the way down.
 */
export const FACE: CSSProperties = {
  translate: `calc(var(--o8-tall) * ${-DOWN.x}) calc(var(--o8-tall) * ${-DOWN.y})`,
  boxShadow: Array.from({ length: STEPS }, (_, step) => {
    const far = (step + 1) / STEPS;
    return `calc(var(--o8-tall) * ${DOWN.x * far}) calc(var(--o8-tall) * ${DOWN.y * far}) 0 var(--o8-wall)`;
  }).join(", "),
};
