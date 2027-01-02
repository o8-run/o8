import type { EnvironmentId, ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import { useGT } from "gt-react";
import { ListOrderedIcon } from "lucide-react";

import { MenuItem } from "../ui/menu";
import { JobDialog } from "./JobDialog";

/** The chat a composer writes in, as something the project's line can wait for. */
export interface ComposerLine {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Null in a chat that has not started, which has nothing to wait for. */
  readonly threadId: ThreadId | null;
  readonly readText: () => string;
  readonly clearText: () => void;
}

export function ComposerLineItem(props: {
  readonly line: ComposerLine;
  readonly onClick: () => void;
}) {
  const gt = useGT();
  return (
    <MenuItem onClick={props.onClick}>
      <ListOrderedIcon />
      {props.line.threadId === null ? gt`Add to the line…` : gt`Start after this merges…`}
    </MenuItem>
  );
}

/** Starts from what is typed, which leaves the composer once it is in the line. */
export function ComposerLineDialog(props: {
  readonly line: ComposerLine;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { environmentId, projectId, threadId, readText, clearText } = props.line;
  return (
    <JobDialog
      open
      onOpenChange={props.onOpenChange}
      environmentId={environmentId}
      projectId={projectId}
      task={readText()}
      onSaved={clearText}
      {...(threadId === null ? {} : { after: threadId })}
    />
  );
}
