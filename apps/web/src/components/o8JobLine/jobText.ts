import type { O8Job } from "@oper8/contracts/o8JobLine";
import { useGT } from "gt-react";

/** The first line of what a job asks, without the marks of a heading. */
export const jobTitleOf = (task: string) =>
  (task.trim().split("\n", 1)[0] ?? "").replace(/^#+\s*/, "").trim() || task.trim();

/** Where a job stands, or why it stopped, in one sentence. */
export function useJobDetail() {
  const gt = useGT();
  const stopped = ({ stopped, pullRequest }: O8Job) => {
    const detail = stopped?.detail ?? "";
    switch (stopped?.reason) {
      case "closed":
        return gt`Pull request #${{ number: pullRequest?.number ?? 0 }} was closed without merging.`;
      case "no-pull-request":
        return gt`It finished without opening a pull request.`;
      case "agent-failed":
        return detail === "" ? gt`The agent failed.` : gt`The agent failed: ${{ detail }}`;
      case "chat-gone":
        return gt`Its chat was deleted before anything merged.`;
      case "could-not-start":
        return gt`It could not start. ${{ detail }}`;
      default:
        return gt`The agent was stopped before it finished.`;
    }
  };
  return (job: O8Job, place: { readonly next: boolean; readonly paused: boolean }) => {
    switch (job.status) {
      case "merged":
        return gt`Merged`;
      case "skipped":
        return gt`Skipped`;
      case "stopped":
        return stopped(job);
      case "starting":
        return job.tries > 0 ? gt`Could not start yet, trying again` : gt`Starting`;
      case "waiting":
        return place.paused && place.next
          ? gt`Next, when you carry on`
          : place.next
            ? gt`Next, once the one above has merged`
            : gt`After that`;
      case "running":
        switch (job.doing) {
          case "asking":
            return gt`Waiting for your answer`;
          case "usage-limit":
            return gt`Waiting for the usage limit to reset`;
          case "pull-request-open":
            return gt`Pull request #${{ number: job.pullRequest?.number ?? 0 }} is open`;
          case "unreadable":
            return gt`Its pull request can't be read right now`;
          default:
            return gt`Working on it`;
        }
    }
  };
}
