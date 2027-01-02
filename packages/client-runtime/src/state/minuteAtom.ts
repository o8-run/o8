import * as Atom from "effect/reactivity/Atom";

import { minuteTick } from "../clock.ts";

/** The time to the minute, ticking, for what comes and goes with time alone. */
export const minuteAtom = Atom.make((get) => {
  const now = () => `${minuteTick.getSnapshot()}:00.000Z`;
  get.addFinalizer(minuteTick.subscribe(() => get.setSelf(now())));
  return now();
});
