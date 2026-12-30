import { weekShareText } from "@oper8/client-runtime/state/o8-limits";
import type { RunId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { part, plural, useGT } from "gt-react";

import { o8Limits } from "../../state/o8Limits";
import { useEnvironmentQuery } from "../../state/query";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** How much of the week's limit this job used, beside its time. Nothing on accounts without one. */
export function JobCost(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly runId: RunId | null | undefined;
}) {
  const { threadRef, runId } = props;
  return threadRef === null || runId == null ? null : (
    <RunCost threadRef={threadRef} runId={runId} />
  );
}

function RunCost(props: { readonly threadRef: ScopedThreadRef; readonly runId: RunId }) {
  const gt = useGT();
  const { environmentId, threadId } = props.threadRef;
  const { data } = useEnvironmentQuery(o8Limits.jobCosts({ environmentId, input: { threadId } }));
  const job = data?.jobs.find(({ runId }) => runId === props.runId);
  if (job === undefined) return null;
  return (
    <SharedTooltipTrigger
      render={<p className="text-muted-foreground text-xs tabular-nums" />}
      label={[
        gt`About $${{ cost: job.usd.toFixed(2) }} at list price, which your plan does not charge.`,
        ...(job.helpers === 0
          ? []
          : [
              gt`With ${plural({ helpers: job.helpers }, { one: part`${{ helpers: job.helpers }} agent it started`, other: part`${{ helpers: job.helpers }} agents it started` })}.`,
            ]),
        ...(job.atLeast ? [gt`Part of its use was not reported, so it was more than this.`] : []),
        gt`Use of the same plan outside this app makes the share look larger.`,
      ].join(" ")}
    >
      {gt`${{ share: weekShareText(job.weekPercent) }} of your week`}
    </SharedTooltipTrigger>
  );
}
