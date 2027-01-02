import type { PullRequestChangeBreakdown } from "@oper8/contracts/pullRequest";
import { summarizeChangedFiles } from "@oper8/shared/changedFileKind";
import type { ProviderFileStats } from "@oper8/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
