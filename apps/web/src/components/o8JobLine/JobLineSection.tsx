import { o8JobTitle } from "@oper8/client-runtime/state/o8-job-line";
import { useAtomValue } from "@effect/atom-react";
import { currentO8Job, type O8Job } from "@oper8/contracts/o8JobLine";
import { T, useGT } from "gt-react";
import { CheckIcon, EllipsisIcon, PlusIcon, SkipForwardIcon } from "lucide-react";
import { useState } from "react";

import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useProject } from "../../state/entities";
import { type EnvironmentO8JobLine, everyO8JobLineAtom } from "../../state/o8JobLine";
import type { ReviewOpens } from "../o8/O8ReviewsList";
import { Group, Row } from "../o8/ReviewRows";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { JobDialog } from "./JobDialog";
import { useJobDetail } from "./jobText";
import { useLineCommands } from "./useLineCommands";

const dotOf = ({ status, doing }: O8Job) =>
  status === "stopped" || doing === "asking" ? "bg-warning" : "bg-info";

function JobRow(
  props: EnvironmentO8JobLine &
    ReviewOpens & {
      readonly job: O8Job;
      readonly commands: ReturnType<typeof useLineCommands>;
      readonly onEndLine: () => void;
    },
) {
  const { environmentId, line, job, commands } = props;
  const { projectId } = line;
  const gt = useGT();
  const detailOf = useJobDetail();
  const [editing, setEditing] = useState(false);
  const current = currentO8Job(line);
  const waiting = line.jobs.filter(({ status }) => status === "waiting");
  const at = waiting.findIndex(({ id }) => id === job.id);
  const isWaiting = at !== -1;
  const detail = detailOf(job, { next: at === 0, paused: line.paused });
  const open = () => {
    if (isWaiting && !job.existing) setEditing(true);
    else if (job.threadId !== null) props.onOpenThread(environmentId, job.threadId);
    else if (job.pullRequest !== null)
      props.onOpenPullRequest({ environmentId, projectId, threadId: null, ...job.pullRequest });
  };
  const steer = (type: "retry" | "skip") =>
    void commands.steer({ projectId, move: { type, jobId: job.id } });
  const moveBefore = (before: string | null) =>
    void commands.change({ projectId, jobId: job.id, before });
  return (
    <div>
      <Row
        mark={
          job.status === "merged" ? (
            <CheckIcon className="size-3.5 text-muted-foreground" />
          ) : job.status === "skipped" ? (
            <SkipForwardIcon className="size-3.5 text-muted-foreground" />
          ) : isWaiting ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {String(at + (current?.status === "waiting" ? 1 : 2))}
            </span>
          ) : (
            <span className={`size-1.5 rounded-full ${dotOf(job)}`} />
          )
        }
        title={o8JobTitle(job.task)}
        detail={job.status === "stopped" ? gt`Stopped here` : detail}
        onClick={open}
        end={
          !commands.allowed || (!isWaiting && job.status !== "running") ? null : (
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Change this job`} />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {isWaiting ? (
                  <>
                    {job.existing ? null : (
                      <MenuItem onClick={() => setEditing(true)}>{gt`Edit`}</MenuItem>
                    )}
                    <MenuItem
                      disabled={at === 0}
                      onClick={() => moveBefore(waiting[at - 1]?.id ?? null)}
                    >
                      {gt`Move up`}
                    </MenuItem>
                    <MenuItem
                      disabled={at === waiting.length - 1}
                      onClick={() => moveBefore(waiting[at + 2]?.id ?? null)}
                    >
                      {gt`Move down`}
                    </MenuItem>
                    <MenuItem
                      variant="destructive"
                      onClick={() => void commands.remove({ projectId, jobId: job.id })}
                    >
                      {gt`Remove`}
                    </MenuItem>
                  </>
                ) : (
                  <MenuItem onClick={() => steer("skip")}>{gt`Don't wait for it`}</MenuItem>
                )}
              </MenuPopup>
            </Menu>
          )
        }
      />
      {job.status === "stopped" ? (
        <div className="flex flex-col gap-2 pr-2 pb-2 pl-8.5">
          <p className="text-xs break-words text-muted-foreground" dir="auto">
            {detail}
          </p>
          <div className="flex flex-wrap gap-1">
            {job.existing ? null : (
              <Button
                size="compact"
                variant="outline"
                disabled={!commands.allowed}
                onClick={() => steer("retry")}
              >
                {gt`Try again`}
              </Button>
            )}
            <Button
              size="compact"
              variant="outline"
              disabled={!commands.allowed}
              onClick={() => steer("skip")}
            >
              {gt`Skip it`}
            </Button>
            <Button
              size="compact"
              variant="ghost"
              disabled={!commands.allowed}
              onClick={props.onEndLine}
            >
              {gt`Stop the line`}
            </Button>
          </div>
        </div>
      ) : null}
      {editing ? (
        <JobDialog
          open
          onOpenChange={setEditing}
          environmentId={environmentId}
          projectId={projectId}
          job={job}
        />
      ) : null}
    </div>
  );
}

function Line(props: EnvironmentO8JobLine & ReviewOpens) {
  const { environmentId, line } = props;
  const { projectId, paused } = line;
  const gt = useGT();
  const project = useProject({ environmentId, projectId });
  const commands = useLineCommands(environmentId);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState(false);
  const current = currentO8Job(line);
  const going = current !== undefined;
  // Of what is done, a line that is going shows only the last one, so what runs now stays in view.
  const shown = going ? line.jobs.slice(Math.max(0, line.jobs.indexOf(current) - 1)) : line.jobs;
  const clear = () => void commands.steer({ projectId, move: { type: "clear" } });
  const title = project?.title ?? "";
  return (
    <Group
      title={
        paused ? gt`Next up in ${{ project: title }}, paused` : gt`Next up in ${{ project: title }}`
      }
      end={
        commands.allowed ? (
          <>
            {going || paused ? (
              <Button
                size="compact"
                variant={paused ? "outline" : "ghost-muted"}
                onClick={() =>
                  void commands.steer({ projectId, move: { type: paused ? "resume" : "pause" } })
                }
              >
                {paused ? gt`Carry on` : gt`Pause`}
              </Button>
            ) : (
              <Button size="compact" variant="ghost-muted" onClick={clear}>
                {gt`Clear`}
              </Button>
            )}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Add to the line`}
              onClick={() => setAdding(true)}
            >
              <PlusIcon />
            </Button>
          </>
        ) : null
      }
    >
      {shown.map((job) => (
        <JobRow
          key={job.id}
          {...props}
          job={job}
          commands={commands}
          onEndLine={() => setEnding(true)}
        />
      ))}
      {adding ? (
        <JobDialog
          open
          onOpenChange={setAdding}
          environmentId={environmentId}
          projectId={projectId}
        />
      ) : null}
      <AlertDialog open={ending} onOpenChange={setEnding}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Stop the line?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Jobs that have not started are removed. Chats and pull requests that are already open stay as they are.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setEnding(false);
                clear();
              }}
            >
              {gt`Stop the line`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Group>
  );
}

function FirstJob() {
  const gt = useGT();
  const { activeThread, activeDraftThread, defaultProjectRef } = useHandleNewThread();
  const [adding, setAdding] = useState(false);
  const project = activeThread ?? activeDraftThread ?? defaultProjectRef;
  if (project === null) return null;
  return (
    <Group title={gt`Next up`}>
      <Row
        mark={<PlusIcon className="size-3.5 text-muted-foreground" />}
        title={gt`Line up a job`}
        detail={gt`Each starts by itself once the one before it has merged`}
        onClick={() => setAdding(true)}
        end={null}
      />
      {adding ? (
        <JobDialog
          open
          onOpenChange={setAdding}
          environmentId={project.environmentId}
          projectId={project.projectId}
        />
      ) : null}
    </Group>
  );
}

/** Every project's line: what runs now, what comes next, and why one stopped. */
export function JobLineSection(props: ReviewOpens) {
  const lines = useAtomValue(everyO8JobLineAtom);
  return lines.length === 0 ? (
    <FirstJob />
  ) : (
    lines.map(({ environmentId, line }) => (
      <Line
        key={`${environmentId}:${line.projectId}`}
        environmentId={environmentId}
        line={line}
        onOpenThread={props.onOpenThread}
        onOpenPullRequest={props.onOpenPullRequest}
      />
    ))
  );
}
