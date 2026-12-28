import { useAtomValue } from "@effect/atom-react";
import type { O8Need } from "@oper8/client-runtime/state/o8-needs-you";

import { o8NeedsAtom } from "../../state/o8NeedsYou";
import { dismissKeyOf, useDismissedFailedLoops } from "../o8/O8ReviewCard";

/** What waits for the owner, without the stopped reviews they put away. */
export function useNeeds(): ReadonlyArray<O8Need> {
  const dismissed = useDismissedFailedLoops();
  return useAtomValue(o8NeedsAtom).filter(
    (need) =>
      need.kind !== "review" ||
      need.loop.status !== "failed" ||
      !dismissed.has(dismissKeyOf(need.loop)),
  );
}
