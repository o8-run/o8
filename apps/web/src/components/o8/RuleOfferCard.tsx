import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8RuleOffer } from "@oper8/contracts/o8ReviewLoop";
import { useGT, useMessages } from "gt-react";
import { ScrollTextIcon } from "lucide-react";

import { o8ReviewLoop } from "../../state/o8ReviewLoop";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { OfferBanner } from "./OfferBanner";

/** The rule offered in this chat, if one waits for an answer or is on its way. */
export function useRuleOffer({ environmentId, threadId }: ScopedThreadRef): O8RuleOffer | null {
  const m = useMessages();
  const mayAnswer = useAtomValue(o8ReviewLoop.answerRule.permissionAtom(environmentId));
  const live = useEnvironmentQuery(o8ReviewLoop.live({ environmentId, input: { threadId } }), m);
  const offer = live.data?.ruleOffers?.findLast(
    (candidate) =>
      candidate.threadId === threadId &&
      // The pull request that adds the rule shows itself in this chat.
      candidate.status !== "added" &&
      candidate.status !== "declined",
  );
  return offer === undefined || !mayAnswer ? null : offer;
}

export function useAnswerRule(environmentId: EnvironmentId, offer: O8RuleOffer) {
  const gt = useGT();
  const m = useMessages();
  const answer = useAtomCommand(o8ReviewLoop.answerRule, { label: "oper8 answer rule offer" });
  return async (accept: boolean) => {
    const result = await answer({ environmentId, input: { offerId: offer.id, accept } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not add the rule`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };
}

/** Offers the line that would stop a mistake the reviewer keeps finding. */
export function RuleOfferCard(props: {
  readonly environmentId: EnvironmentId;
  readonly offer: O8RuleOffer;
}) {
  const { environmentId, offer } = props;
  const gt = useGT();
  const answer = useAnswerRule(environmentId, offer);
  const { status, file, rule } = offer;
  const text =
    status === "adding"
      ? { title: gt`Adding the rule`, detail: gt`Opening a pull request for ${{ file }}` }
      : status === "failed"
        ? { title: gt`Could not add the rule`, detail: offer.error ?? "" }
        : {
            title: gt`Make it a rule?`,
            detail: gt`The reviewer found this in ${{ count: offer.pullRequests.length }} pull requests. Yes adds this line to ${{ file }}:`,
          };
  return (
    <OfferBanner
      state={status === "adding" ? "working" : status === "failed" ? "failed" : "asking"}
      icon={<ScrollTextIcon />}
      title={text.title}
      detail={text.detail}
      quote={rule}
      onYes={() => void answer(true)}
      onNo={() => void answer(false)}
    />
  );
}
