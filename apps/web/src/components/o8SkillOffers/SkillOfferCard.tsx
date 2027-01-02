import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8SkillOffer } from "@oper8/contracts/o8SkillOffers";
import { useGT, useMessages } from "gt-react";
import { BoxIcon } from "lucide-react";
import { useEffect } from "react";

import { o8SkillOffers } from "../../state/o8SkillOffers";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { OfferBanner } from "../o8/OfferBanner";
import { toastManager } from "../ui/toast";

const SAVED_SHOWS_FOR_MS = 8_000;

/**
 * Offers to save a job the owner keeps asking for as a skill, attached to the message box of the
 * chat that asked for it. After a design by Phil Pitus
 * (https://x.com/pitus_/status/2131039108982038843); no code was taken from it.
 */
export function SkillOfferCard({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  const mayAnswer = useAtomValue(o8SkillOffers.save.permissionAtom(environmentId));
  const live = useEnvironmentQuery(o8SkillOffers.live({ environmentId, input: {} }), m);
  const offer = live.data?.offers.findLast((candidate) => candidate.threadId === threadId);
  return offer === undefined || !mayAnswer ? null : (
    <OfferCard key={offer.id} environmentId={environmentId} offer={offer} />
  );
}

function OfferCard({
  environmentId,
  offer,
}: Pick<ScopedThreadRef, "environmentId"> & { readonly offer: O8SkillOffer }) {
  const gt = useGT();
  const m = useMessages();
  const save = useAtomCommand(o8SkillOffers.save, { label: "oper8 save skill" });
  const dismiss = useAtomCommand(o8SkillOffers.dismiss, { label: "oper8 dismiss skill offer" });
  const { status, job, times } = offer;
  const input = { offerId: offer.id };

  const onSave = async () => {
    const result = await save({ environmentId, input });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not save the skill`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };
  const onDismiss = () => void dismiss({ environmentId, input });

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a timer clears the saved card once it has been on screen long enough to read
  useEffect(() => {
    if (status !== "saved") return;
    const timer = setTimeout(
      () => void dismiss({ environmentId, input: { offerId: offer.id } }),
      SAVED_SHOWS_FOR_MS,
    );
    return () => clearTimeout(timer);
  }, [status, dismiss, environmentId, offer.id]);

  const text = {
    offered: {
      title: gt`Turn this into a skill?`,
      detail: offer.thisWeek
        ? gt`You've asked for ${{ job }} ${{ times }} times this week.`
        : gt`You've asked for ${{ job }} ${{ times }} times in two weeks.`,
    },
    saving: { title: `/${offer.skill}`, detail: gt`Saving skill` },
    saved: { title: `/${offer.skill}`, detail: gt`Saved. Type / to use it.` },
    failed: { title: `/${offer.skill}`, detail: gt`Could not save the skill` },
  }[status];

  return (
    <OfferBanner
      state={status === "offered" ? "asking" : status === "saving" ? "working" : status}
      icon={<BoxIcon />}
      title={text.title}
      detail={text.detail}
      onYes={() => void onSave()}
      onNo={onDismiss}
    />
  );
}
