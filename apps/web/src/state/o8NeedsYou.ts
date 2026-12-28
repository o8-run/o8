import { minuteTick } from "@oper8/client-runtime/clock";
import { createO8ChatNeedsAtom, o8Needs } from "@oper8/client-runtime/state/o8-needs-you";
import * as Atom from "effect/reactivity/Atom";

import { everyO8JobLineAtom } from "./o8JobLine";
import { everyO8ReviewAtom } from "./o8ReviewLoop";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

const nowAtom = Atom.make((get) => {
  const now = () => `${minuteTick.getSnapshot()}:00.000Z`;
  get.addFinalizer(minuteTick.subscribe(() => get.setSelf(now())));
  return now();
});

const chatNeedsAtom = createO8ChatNeedsAtom({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
  nowAtom,
});

/** What waits for the owner on every connected computer, the most urgent first. */
export const o8NeedsAtom = Atom.make((get) =>
  o8Needs({
    chats: get(chatNeedsAtom),
    lines: get(everyO8JobLineAtom),
    reviews: get(everyO8ReviewAtom).reviews,
  }),
);
