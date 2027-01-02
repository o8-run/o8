import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { formatTokens } from "@oper8/shared/usageFormat";
import { useGT, useLocale } from "gt-react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import { openBrief } from "./briefDialogStore";
import { useBrief } from "./useBrief";

/** From here on, every message costs a re-read of a long chat, so a fresh one is worth offering. */
const LONG_CHAT_TOKENS = 150_000;

/** The chat's goal and the step it is on; opens the page. A long chat without one offers it. */
export function ThreadDetailsBrief(props: {
  readonly threadRef: ScopedThreadRef;
  readonly usedTokens: number;
  readonly compact: boolean;
}) {
  const { threadRef, usedTokens, compact } = props;
  const gt = useGT();
  const locale = useLocale();
  const { brief } = useBrief(threadRef);
  if (brief === undefined || (brief === null && usedTokens < LONG_CHAT_TOKENS)) return null;
  const done = brief?.left.filter(({ state }) => state === "done").length ?? 0;
  const total = brief?.left.length ?? 0;
  const title = brief?.goal ?? gt`Write a brief`;
  const step =
    brief === null
      ? gt`This chat holds ${{ tokens: formatTokens(usedTokens, locale) }} tokens. Start fresh from one page.`
      : (
          brief.left.find(({ state }) => state === "now") ??
          brief.left.find(({ state }) => state === "next")
        )?.text;
  return (
    <ThreadDetailsSection
      headingId="thread-details-brief-heading"
      title={gt({ context: "one-page summary of a chat" })`Brief`}
      showHeading={!compact}
      actions={
        total === 0 ? undefined : (
          <span
            className={cn(
              "text-2xs font-medium tabular-nums",
              done === total ? "text-success-foreground" : "text-muted-foreground",
            )}
          >
            {done}/{total}
          </span>
        )
      }
    >
      <ThreadDetailsControl
        multiline
        variant="ghost"
        aria-haspopup="dialog"
        onClick={() => openBrief(threadRef)}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 whitespace-normal">
          <span dir={textDirection(title)} className="line-clamp-2 wrap-anywhere">
            {title}
          </span>
          {step === undefined || compact ? null : (
            <span
              dir={textDirection(step)}
              className="line-clamp-2 text-xs font-normal wrap-anywhere text-muted-foreground"
            >
              {step}
            </span>
          )}
        </span>
      </ThreadDetailsControl>
    </ThreadDetailsSection>
  );
}
