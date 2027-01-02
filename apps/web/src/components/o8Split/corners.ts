import { type CurveBuilderOutput, getCurveBuilder } from "@lisse/core/path";

/** The corner every card draws in CSS, as `--o8-corner` and `--o8-corner-shape` in index.css say it. */
export const CARD_RADIUS = 30.6;
const EXPONENT = 3.65;
/** Beside `--o8-corner-window` in index.css, and parallel to it 4 px further in. */
export const WINDOW_RADIUS = 10.2;

const corner = (radius: number, exponent: number): CurveBuilderOutput =>
  getCurveBuilder("superellipse")({
    cornerRadius: radius,
    exponent,
    smoothing: 0,
    preserveSmoothing: true,
    roundingAndSmoothingBudget: Number.POSITIVE_INFINITY,
  });

/**
 * A line beside a card's bottom right corner, in a box with room for its own width. A copy of the
 * curve further out is not parallel to it: these numbers are fitted for a line 6.5 px off the card,
 * and keep that distance to within a twentieth of a pixel at any zoom.
 */
export function cornerLine(zoom: number, width: number): { size: number; path: string } {
  const { p, pathSegment } = corner(CARD_RADIUS * zoom + 4.4, Math.min(3.5, 2.35 + 0.65 * zoom));
  // The curve is over before the card's own is, so the line goes on a little beside the straight side.
  const straight = 4;
  const size = p + straight + width;
  const edge = size - width / 2;
  return {
    size,
    path: `M${edge} ${width / 2}V${edge - p}${pathSegment("BR")}H${width / 2}`,
  };
}

/**
 * The card's shape for `clip-path`, this far inside its box, at any size. Its right corners are the
 * window's where it sits in them.
 */
export function cardClip(inset: number, inWindow = { top: false, bottom: false }): string {
  const own = corner(CARD_RADIUS, EXPONENT);
  const windows = corner(WINDOW_RADIUS, EXPONENT);
  const topRight = inWindow.top ? windows : own;
  const bottomRight = inWindow.bottom ? windows : own;
  const near = `${inset + own.p}px`;
  const far = (from: CurveBuilderOutput) => `calc(100% - ${inset + from.p}px)`;
  const side = `calc(100% - ${inset}px)`;
  const turn = (from: CurveBuilderOutput, orient: "TR" | "BR" | "BL" | "TL") =>
    from
      .pathSegment(orient)
      .trim()
      .split(/(?=c)/)
      .map((part) => {
        const [ax, ay, bx, by, x, y] = part
          .slice(1)
          .trim()
          .split(/\s+/)
          .map((value) => `${value}px`);
        return `curve by ${x} ${y} with ${ax} ${ay} / ${bx} ${by}`;
      })
      .join(", ");
  return `shape(from ${near} ${inset}px, hline to ${far(topRight)}, ${turn(topRight, "TR")}, line to ${side} ${far(bottomRight)}, ${turn(bottomRight, "BR")}, hline to ${near}, ${turn(own, "BL")}, line to ${inset}px ${near}, ${turn(own, "TL")}, close)`;
}
