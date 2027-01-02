import { useAtomValue } from "@effect/atom-react";
import { resolveThreadListStatus } from "@oper8/client-runtime/state/thread-status";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { environmentThreadShells } from "../../state/threads";

const PLAIN_AFTER_MS = 2_000;

const anyThreadWorkingAtom = Atom.make((get) =>
  get(environmentThreadShells.threadShellsAtom).some((thread) => {
    const status = resolveThreadListStatus(thread);
    return status === "working" || status === "preparing";
  }),
).pipe(Atom.withLabel("dock-any-thread-working"));

/** Lights the Dock icon while an agent works, so the Mac shows it with the window out of sight. */
export function DockWorkingLight() {
  const working = useAtomValue(anyThreadWorkingAtom);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the Dock icon lives in the desktop shell
  useEffect(() => {
    const light = window.desktopBridge?.setDockWorking;
    if (!light) return;
    // One turn often follows another at once; waiting keeps the icon from blinking between them.
    const timer = setTimeout(
      () => void light(working).catch(() => undefined),
      working ? 0 : PLAIN_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [working]);

  return null;
}
