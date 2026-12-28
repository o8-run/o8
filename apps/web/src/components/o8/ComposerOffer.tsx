import type { ScopedThreadRef } from "@oper8/contracts/environment";

import { SkillOfferCard } from "../o8SkillOffers/SkillOfferCard";
import { RuleOfferCard, useRuleOffer } from "./RuleOfferCard";

/** What oper8 offers above the message box, one thing at a time. */
export function ComposerOffer({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const rule = useRuleOffer(threadRef);
  return rule === null ? (
    <SkillOfferCard threadRef={threadRef} />
  ) : (
    <RuleOfferCard key={rule.id} environmentId={threadRef.environmentId} offer={rule} />
  );
}
