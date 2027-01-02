import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { FreshChatCard } from "../o8Brief/FreshChatCard";
import { useBrief } from "../o8Brief/useBrief";
import { SkillOfferCard } from "../o8SkillOffers/SkillOfferCard";
import { RuleOfferCard, useRuleOffer } from "./RuleOfferCard";

/** What oper8 offers above the message box, one thing at a time. */
export function ComposerOffer({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { fresh } = useBrief(threadRef);
  const rule = useRuleOffer(threadRef);
  if (fresh !== undefined) return <FreshChatCard threadRef={threadRef} fresh={fresh} />;
  return rule === null ? (
    <SkillOfferCard threadRef={threadRef} />
  ) : (
    <RuleOfferCard key={rule.id} environmentId={threadRef.environmentId} offer={rule} />
  );
}
