import type { MapBox, MapShift } from "@oper8/client-runtime/state/o8-code-map-layout";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { TILT } from "./tilt";

interface Camera {
  /** Where the map's zero point is, in pixels of the card. */
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

const EDGE = 18;
const LARGEST = 4;
const SETTLE_MS = 140;

const between = (least: number, value: number, most: number) =>
  Math.max(least, Math.min(most, value));

const fitTo = (box: MapBox, { width, height }: Size): Camera => {
  const zoom = Math.max(
    0.05,
    Math.min(1.5, (width - 2 * EDGE) / box.w, (height - 2 * EDGE) / box.h),
  );
  return {
    zoom,
    x: (width - box.w * zoom) / 2 - box.x * zoom,
    y: (height - box.h * zoom) / 2 - box.y * zoom,
  };
};

/** `live` is how much larger it is shown for now than it was drawn. */
export const cameraTransform = ({ x, y }: MapShift, live = 1): string =>
  `translate(${x}px, ${y}px) scale(${live}) ${TILT}`;

/** The size of an element, and null until it has one. */
export function useElementSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the map is laid out for the size its card has on screen
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((now) =>
        width === 0 || height === 0 || (now?.width === width && now.height === height)
          ? now
          : { width, height },
      );
    };
    measure();
    return observeResize(element, measure);
  }, []);
  return { ref, size };
}

/**
 * Moves over the map without drawing it again: only the world's transform changes until the hand
 * rests, and then the blocks are drawn once at the new zoom, sharp and with as much as fits them.
 */
export function useMapCamera(props: {
  /** All of the map as it is seen, not as it lies on the table. */
  readonly box: MapBox;
  readonly size: Size;
  /** Whether a pinch past the map's own limit belongs to the canvas around it. */
  readonly passZoom: boolean;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState<Camera | null>(null);
  const fitted = fitTo(props.box, props.size);
  const camera = moved ?? fitted;
  const liveRef = useRef<Camera | null>(null);
  const settleRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const move = (next: Camera) => {
    liveRef.current = next;
    if (worldRef.current)
      worldRef.current.style.transform = cameraTransform(next, next.zoom / camera.zoom);
    clearTimeout(settleRef.current);
    settleRef.current = setTimeout(() => {
      liveRef.current = null;
      setMoved(next);
    }, SETTLE_MS);
  };
  const now = () => liveRef.current ?? camera;
  const panBy = (x: number, y: number) => {
    const from = now();
    // Some of the map always stays in view, so nobody gets lost beside it.
    const { box, size } = props;
    move({
      zoom: from.zoom,
      x: between(60 - (box.x + box.w) * from.zoom, from.x + x, size.width - 60 - box.x * from.zoom),
      y: between(
        60 - (box.y + box.h) * from.zoom,
        from.y + y,
        size.height - 60 - box.y * from.zoom,
      ),
    });
  };
  /** Around the middle unless told where. False when it is as far out as it goes. */
  const zoomBy = (by: number, around?: MapShift) => {
    const at = around ?? { x: props.size.width / 2, y: props.size.height / 2 };
    const from = now();
    const zoom = between(fitted.zoom * 0.8, from.zoom * by, LARGEST);
    if (zoom === from.zoom) return false;
    const ratio = zoom / from.zoom;
    move({ zoom, x: at.x - (at.x - from.x) * ratio, y: at.y - (at.y - from.y) * ratio });
    return true;
  };
  const fit = () => {
    clearTimeout(settleRef.current);
    liveRef.current = null;
    if (worldRef.current) worldRef.current.style.transform = cameraTransform(fitted);
    setMoved(null);
  };
  /** Keeps the view where it is while the map under it grows, so a block stays where it was put. */
  const hold = () => setMoved(now());
  /** Moves only as far as it takes to have a block whole in view. */
  const show = (box: MapBox) => {
    const { x, y, zoom } = now();
    const { width, height } = props.size;
    const nudge = (start: number, length: number, room: number) =>
      start < EDGE
        ? EDGE - start
        : Math.min(0, Math.max(EDGE - start, room - EDGE - start - length));
    const [dx, dy] = [
      nudge(x + box.x * zoom, box.w * zoom, width),
      nudge(y + box.y * zoom, box.h * zoom, height),
    ];
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) panBy(dx, dy);
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const view = viewRef.current;
    if (!view) return;
    const rect = view.getBoundingClientRect();
    // The open canvas may show this card larger or smaller than it is.
    const shownAt = rect.width / view.offsetWidth || 1;
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const pinch = event.ctrlKey || event.metaKey;
    const [dx, dy] = [event.deltaX * lines, event.deltaY * lines];
    // Scrolling sideways, or with Shift, moves along the map. Any other scroll goes nearer or back.
    if (!pinch && Math.abs(dx) > Math.abs(dy)) panBy(-dx / shownAt, -dy / shownAt);
    else {
      const by = Math.exp(pinch ? -between(-60, dy, 60) * 0.01 : -between(-120, dy, 120) * 0.0022);
      const at = {
        x: (event.clientX - rect.x) / shownAt,
        y: (event.clientY - rect.y) / shownAt,
      };
      if (!zoomBy(by, at) && pinch && props.passZoom) return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- React's wheel listeners are passive, and a pinch must zoom the map, not the app
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const listen = (event: WheelEvent) => onWheel(event);
    view.addEventListener("wheel", listen, { passive: false });
    return () => {
      clearTimeout(settleRef.current);
      view.removeEventListener("wheel", listen);
    };
  }, []);

  return { viewRef, worldRef, camera, isMoved: moved !== null, panBy, zoomBy, fit, hold, show };
}
