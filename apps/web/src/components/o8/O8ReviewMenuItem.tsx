import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewLoopReviewInput } from "@oper8/contracts/o8ReviewLoop";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ScanSearchIcon } from "lucide-react";
import { useState } from "react";

import { o8ReviewLoop } from "../../state/o8ReviewLoop";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { MenuItem } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Asks for a review of this pull request, whoever wrote it, and opens the thread that shows it. */
export function O8ReviewMenuItem(props: {
  readonly environmentId: EnvironmentId;
  readonly input: O8ReviewLoopReviewInput;
}) {
  const { environmentId, input } = props;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const allowed = useAtomValue(o8ReviewLoop.review.permissionAtom(environmentId));
  const review = useAtomCommand(o8ReviewLoop.review, { label: "oper8 review a pull request" });

  const start = async () => {
    setOpening(true);
    const result = await review({ environmentId, input });
    setOpening(false);
    if (result._tag === "Success") {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, result.value.authorThreadId)),
      });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not start the review`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  return (
    <MenuItem closeOnClick={false} disabled={opening || !allowed} onClick={() => void start()}>
      <ScanSearchIcon className="mt-1 size-3.5 shrink-0 self-start" />
      <span className="flex min-w-0 flex-col">
        <span>{opening ? gt`Opening...` : gt`Review it for me`}</span>
        <span className="text-xs text-muted-foreground">
          <T>An agent looks for problems and reports to you. Nothing is posted.</T>
        </span>
      </span>
    </MenuItem>
  );
}
