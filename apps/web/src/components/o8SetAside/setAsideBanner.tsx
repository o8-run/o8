import { setAsideLine } from "@oper8/client-runtime/state/o8-set-aside";
import type { ThreadPendingUserInput } from "@oper8/client-runtime/state/thread-requests";
import type { RuntimeRequestId } from "@oper8/contracts/baseSchemas";
import { mSource, msg } from "gt-react";
import { BookmarkIcon } from "lucide-react";

import type { MessageResolver } from "../../i18n/messages";
import { ComposerBanner } from "../chat/ComposerBanner";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";

/**
 * The question the agent went on without, one line above the message box.
 * Idea: @eyexayuh's queue that skips what needs more input,
 * https://x.com/eyexayuh/status/2112042083536236933
 */
export function setAsideBannerItem(
  input: {
    readonly questions: ReadonlyArray<ThreadPendingUserInput>;
    readonly disabled: boolean;
    readonly onOpen: (requestId: RuntimeRequestId) => void;
    readonly onDrop: (requestId: RuntimeRequestId) => void;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem | null {
  const [first] = input.questions;
  if (first === undefined) return null;
  const count = input.questions.length;
  return {
    id: "o8-set-aside",
    variant: "info",
    icon: <BookmarkIcon />,
    title: (
      <>
        {resolve(msg("Set aside"))}{" "}
        <span className="font-normal text-muted-foreground" dir="auto">
          {setAsideLine(first)}
        </span>
      </>
    ),
    actions: (
      <>
        {count > 1 ? <ComposerBanner.Count>1/{count}</ComposerBanner.Count> : null}
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={input.disabled}
          onClick={() => input.onDrop(first.requestId)}
        >
          {resolve(msg("Drop it"))}
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={input.disabled}
          onClick={() => input.onOpen(first.requestId)}
        >
          {resolve(msg("Answer"))}
        </Button>
      </>
    ),
  };
}
