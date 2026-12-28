import type { EnvironmentId } from "@oper8/contracts/baseSchemas";

import { O8AskWebFeature } from "../components/o8Ask/AskSettings";
import { O8BotsWebFeature } from "../components/o8Bots/O8BotsFeature";
import { O8ComputerUseWebFeature } from "../components/o8ComputerUse/O8ComputerUseSettings";
import { O8BriefWebFeature } from "../components/o8Brief/BriefDialog";
import { DrawTalkWebFeature } from "../components/o8DrawTalk/DrawTalkFeature";
import { NeedsYouWebFeature } from "../components/o8NeedsYou/NeedsYouSidebarRow";
import { O8ReplyStyleWebFeature } from "../components/o8ReplyStyle/O8ReplyStyleSettings";
import { O8SkillOffersWebFeature } from "../components/o8SkillOffers/O8SkillOffersSettings";
import { O8PhoneSetupWebFeature } from "../components/o8Phone/PhoneSetup";
import { O8ShortcutsWebFeature } from "../components/o8Shortcuts/ShortcutSheet";
import { SymonWebFeature } from "../components/symon/SymonVoiceSettings";
import {
  type O8ComposerRecipient,
  type O8SettingsSectionProps,
  type O8WebFeature,
} from "./webFeature";

/**
 * Active oper8 web features. Core `Sidebar.tsx`, `O8SettingsPanel.tsx`, and composer
 * hooks consume these single entry points so new oper8 features stay in one place.
 */
export const O8_WEB_FEATURES: ReadonlyArray<O8WebFeature> = [
  SymonWebFeature,
  NeedsYouWebFeature,
  DrawTalkWebFeature,
  O8ReplyStyleWebFeature,
  O8AskWebFeature,
  O8SkillOffersWebFeature,
  O8BotsWebFeature,
  O8ComputerUseWebFeature,
  O8ShortcutsWebFeature,
  O8BriefWebFeature,
  O8PhoneSetupWebFeature,
];

export function O8SidebarSections() {
  if (O8_WEB_FEATURES.length === 0) return null;
  return (
    <>
      {O8_WEB_FEATURES.map((feature) => {
        const Section = feature.sidebarSection;
        return Section ? <Section key={feature.id} /> : null;
      })}
    </>
  );
}

export function O8Hosts() {
  return (
    <>
      {O8_WEB_FEATURES.map((feature) => {
        const Host = feature.host;
        return Host ? <Host key={feature.id} /> : null;
      })}
    </>
  );
}

export function O8SettingsSections(props: O8SettingsSectionProps) {
  if (O8_WEB_FEATURES.length === 0) return null;
  return (
    <>
      {O8_WEB_FEATURES.map((feature) => {
        const Section = feature.settingsSection;
        return Section ? <Section key={feature.id} projects={props.projects} /> : null;
      })}
    </>
  );
}

export function useO8ComposerRecipients(
  environmentId: EnvironmentId | null,
): ReadonlyArray<O8ComposerRecipient> {
  const recipients: Array<O8ComposerRecipient> = [];
  for (const feature of O8_WEB_FEATURES) {
    if (feature.useComposerRecipients) {
      recipients.push(...feature.useComposerRecipients(environmentId));
    }
  }
  return recipients;
}

/**
 * Matches a leading `@handle <message>` against registered oper8 recipients (Bots and `@symon`).
 * Mentions later in the sentence stay ordinary text for the active thread.
 */
export function matchLeadingO8Recipient(
  prompt: string,
  recipients: ReadonlyArray<O8ComposerRecipient>,
): { readonly recipient: O8ComposerRecipient; readonly body: string } | null {
  const match = /^\s*@([a-z0-9_-]+)[,:]?\s+([\s\S]+)$/i.exec(prompt);
  if (match === null) return null;
  const handle = match[1]?.toLowerCase();
  const body = match[2]?.trim();
  if (!handle || !body) return null;
  const recipient = recipients.find((candidate) => candidate.handle.toLowerCase() === handle);
  if (recipient === undefined) return null;
  return { recipient, body };
}
