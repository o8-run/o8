import { createPortal } from "react-dom";

import { o8LookActive } from "../../o8Look";
import { isMovingGround, useGround } from "./canvasGround";

function draw(parent: HTMLDivElement): () => void {
  const stop = new AbortController();
  const { ground } = useGround.getState();
  if (isMovingGround(ground))
    void import("./movingGround")
      .then(({ drawMovingGround }) => drawMovingGround(parent, ground, stop.signal))
      // Without WebGL the canvas keeps its plain ground.
      .catch(() => {});
  return () => stop.abort();
}

function MovingGround() {
  const ground = useGround((state) => state.ground);
  return isMovingGround(ground) ? (
    <div
      key={ground}
      ref={draw}
      aria-hidden
      data-o8-moving-ground={ground}
      className="pointer-events-none absolute inset-0"
    />
  ) : null;
}

/** In oper8's look the sidebar and the page float on the window, so it runs behind all of it. */
export const O8WindowGround = () =>
  o8LookActive() ? createPortal(<MovingGround />, document.body) : null;

/** Elsewhere the sidebar and the page are solid, and it shows only between the canvas's cards. */
export const O8CanvasGround = () => (o8LookActive() ? null : <MovingGround />);
