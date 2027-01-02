import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { returnToReadAloudOnceOpen } from "../../speech/readAloudHighlight";
import { useThreadTitle } from "../../state/threadTitles";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The name of the thread being read, and the way back to the word being read in it. */
export function useReadAloudThread(thread: ScopedThreadRef) {
  const gt = useGT();
  const navigate = useNavigate();
  const title = useThreadTitle(thread, thread.environmentId) ?? gt`Untitled thread`;
  return {
    title,
    label: gt`Back to ${{ title }}`,
    open: () => {
      returnToReadAloudOnceOpen();
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(thread) });
    },
  };
}

/** In another thread's player, where "Jump to current" is in the thread's own. */
export function ReadAloudThreadLink({ thread }: { readonly thread: ScopedThreadRef }) {
  const { title, label, open } = useReadAloudThread(thread);
  return (
    <SharedTooltipTrigger
      render={
        <Badge
          variant="info"
          size="control"
          className="min-w-0 max-w-56 shrink"
          render={<button type="button" aria-label={label} onClick={open} />}
        />
      }
      label={label}
    >
      <ArrowLeftIcon />
      <span className="truncate" dir={textDirection(title)}>
        {title}
      </span>
    </SharedTooltipTrigger>
  );
}
