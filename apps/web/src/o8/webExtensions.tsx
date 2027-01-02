import type { EnvironmentId } from "@oper8/contracts/baseSchemas";

import { isScratchProject } from "@oper8/client-runtime/state/projects";

import { O8ReviewLoopWebFeature } from "../components/o8/O8ReviewLoopSettings";
import { O8AskWebFeature } from "../components/o8Ask/AskSettings";
import { O8BotsWebFeature } from "../components/o8Bots/O8BotsFeature";
import { O8ComputerUseWebFeature } from "../components/o8ComputerUse/O8ComputerUseSettings";
import { O8BriefWebFeature } from "../components/o8Brief/BriefDialog";
import { O8CustomerReportsWebFeature } from "../components/o8CustomerReports/CustomerReportsSettings";
import { O8MailWebFeature } from "../components/o8Mail/O8MailSettings";
import { DrawTalkWebFeature } from "../components/o8DrawTalk/DrawTalkFeature";
import { NeedsYouWebFeature } from "../components/o8NeedsYou/NeedsYouSidebarRow";
import { O8LimitsWebFeature } from "../components/o8Limits/O8LimitsSettings";
import { O8ReplyStyleWebFeature } from "../components/o8ReplyStyle/O8ReplyStyleSettings";
import { O8SkillOffersWebFeature } from "../components/o8SkillOffers/O8SkillOffersSettings";
import { O8PhoneSetupWebFeature } from "../components/o8Phone/PhoneSetup";
import { O8ShortcutsWebFeature } from "../components/o8Shortcuts/ShortcutSheet";
import { VoiceKeysWebFeature } from "../components/o8VoiceKeys/VoiceKeysFeature";
import { SymonWebFeature } from "../components/symon/SymonVoiceSettings";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useServerConfigs,
} from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import type { O8ComposerRecipient, O8SettingsPagePath, O8WebFeature } from "./webFeature";

/**
 * Active oper8 web features. Core `Sidebar.tsx`, the settings pages, and composer
 * hooks consume these single entry points so new oper8 features stay in one place.
 */
export const O8_WEB_FEATURES: ReadonlyArray<O8WebFeature> = [
  O8ReviewLoopWebFeature,
  SymonWebFeature,
  VoiceKeysWebFeature,
  NeedsYouWebFeature,
  DrawTalkWebFeature,
  O8ReplyStyleWebFeature,
  O8AskWebFeature,
  O8LimitsWebFeature,
  O8MailWebFeature,
  O8CustomerReportsWebFeature,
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

/** oper8's sections of one settings page, in the order the features are listed above. */
export function O8SettingsSections(props: { readonly page: O8SettingsPagePath }) {
  const serverConfigs = useServerConfigs();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { scope, deviceOnly } = useSettingsScope();
  const projectsKnown = useAllEnvironmentShellsBootstrapped();
  const projects = useProjects()
    .filter(
      (project) =>
        project.isScratch !== true &&
        !isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
    )
    .toSorted((a, b) => a.title.localeCompare(b.title));
  // Projects head their page, so what follows waits until they are known.
  if (projects.length === 0 && !projectsKnown) return null;
  // They belong to this computer, so a page narrowed to another one or to a project leaves them out.
  const covered =
    deviceOnly ||
    ((scope.kind === "all" || scope.kind === "environment") &&
      primaryEnvironmentId !== null &&
      scope.environmentIds.includes(primaryEnvironmentId));
  if (!covered) return null;
  return (
    <>
      {O8_WEB_FEATURES.map((feature) => {
        if (feature.settings?.page !== props.page) return null;
        const Section = feature.settings.section;
        return <Section key={feature.id} projects={projects} />;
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
