import { scopeThreadRef } from "@oper8/client-runtime/environment";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8FreshStart } from "@oper8/contracts/o8Brief";
import { useGT } from "gt-react";
import { SproutIcon } from "lucide-react";
import { useState } from "react";

import { OfferBanner } from "../o8/OfferBanner";
import { useBrief, useBriefCommands } from "./useBrief";

/**
 * Offers a fresh chat where this one spends most of its usage on reading itself again, and says
 * where the work went once it moved. The server decides when, so it stays rare.
 */
export function FreshChatCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly fresh: O8FreshStart;
}) {
  const { threadRef, fresh } = props;
  const gt = useGT();
  const { brief } = useBrief(threadRef);
  const { allowed, show, freshStart, notNow } = useBriefCommands(threadRef);
  const [asking, setAsking] = useState(false);
  const newer = brief?.carriedTo ?? null;
  if (!allowed && fresh !== "moved") return null;

  const start = async () => {
    setAsking(true);
    await freshStart();
    setAsking(false);
  };
  const state = asking && fresh !== "moved" ? "working" : fresh;
  const text = {
    offered: {
      title: gt`This chat is full`,
      detail: gt`It spends most of its usage on reading itself again. A fresh chat starts from one page: your rules, what is left and what you said last.`,
    },
    working: {
      title: gt`Moving to a fresh chat`,
      detail: gt`The agent finishes what it is on, then writes everything down. What waits in line moves along.`,
    },
    failed: {
      title: gt`Could not start the fresh chat`,
      detail: gt`The last answer here says why.`,
    },
    moved: {
      title: gt`Moved to a fresh chat`,
      detail: gt`What you write here stays here.`,
    },
  }[state];
  return (
    <OfferBanner
      state={state === "offered" ? "asking" : state === "moved" ? "saved" : state}
      icon={<SproutIcon />}
      title={text.title}
      detail={text.detail}
      yesLabel={gt`Carry on fresh`}
      onYes={() => void start()}
      onNo={() => void notNow()}
      open={
        newer === null ? undefined : () => void show(scopeThreadRef(threadRef.environmentId, newer))
      }
    />
  );
}
