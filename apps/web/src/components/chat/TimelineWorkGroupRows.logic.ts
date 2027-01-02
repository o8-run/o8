import { toServerClock } from "@oper8/client-runtime/clock";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@oper8/shared/orchestrationTimingCopy";
import type { M } from "gt-react";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, Date.now()) - startedAtMs, m);
}
