import { makeStillHere } from "@oper8/client-runtime/state/o8-set-aside";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useState } from "react";

import { o8SetAside } from "../../state/o8SetAside";
import { useAtomCommand } from "../../state/use-atom-command";

/** Reading, pointing at or typing in a chat whose agent waits for an answer keeps its question open. */
export function useStillHere(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly waiting: boolean;
}) {
  const send = useAtomCommand(o8SetAside.stillHere, { label: "still here", reportFailure: false });
  const [say] = useState(() =>
    makeStillHere(({ environmentId, threadId }) => {
      void send({ environmentId, input: { threadId } });
    }),
  );
  const { threadRef, waiting } = input;
  if (!waiting || threadRef === null) return null;
  const here = () => say(threadRef);
  return {
    onPointerDownCapture: here,
    onPointerMoveCapture: here,
    onWheelCapture: here,
    onKeyDownCapture: here,
  };
}
