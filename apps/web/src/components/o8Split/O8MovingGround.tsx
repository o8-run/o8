import { RegistryContext } from "@effect/atom-react";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { use } from "react";
import { createPortal } from "react-dom";

import { o8Look, o8LookActive, subscribeO8Look } from "../../o8Look";
import { o8MoodAtom } from "../../state/o8Mood";
import { isMovingGround, useGround } from "./canvasGround";
import type { MoodSource } from "./groundMood";

/** How the agents are doing, or nothing while the ground is asked to keep to itself. */
const moodSource = (registry: AtomRegistry.AtomRegistry): MoodSource => ({
  get: () => (o8Look().mood ? registry.get(o8MoodAtom) : null),
  subscribe: (listener) => {
    const leaveMood = registry.subscribe(o8MoodAtom, listener);
    const leaveLook = subscribeO8Look(listener);
    return () => {
      leaveMood();
      leaveLook();
    };
  },
});

function draw(parent: HTMLDivElement, registry: AtomRegistry.AtomRegistry): () => void {
  const stop = new AbortController();
  const { ground } = useGround.getState();
  if (isMovingGround(ground))
    void import("./movingGround")
      .then(({ drawMovingGround }) =>
        drawMovingGround(parent, ground, moodSource(registry), stop.signal),
      )
      // Without WebGL the canvas keeps its plain ground.
      .catch(() => {});
  const { body } = document;
  const behindWindow = parent.parentElement === body;
  if (behindWindow) body.dataset.o8WindowGround = parent.dataset.o8MovingGround;
  return () => {
    stop.abort();
    if (behindWindow) delete body.dataset.o8WindowGround;
  };
}

function MovingGround() {
  const ground = useGround((state) => state.ground);
  const registry = use(RegistryContext);
  return isMovingGround(ground) ? (
    <div
      key={ground}
      ref={(parent) => (parent ? draw(parent, registry) : undefined)}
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
