import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import type { ComponentType } from "react";

export interface O8ComposerRecipient {
  readonly id: string;
  readonly kind: "bot" | "symon";
  readonly name: string;
  readonly handle: string;
  readonly subtitle?: string;
  readonly send: (input: {
    readonly environmentId: EnvironmentId;
    readonly originThreadId: string;
    readonly text: string;
  }) => Promise<void>;
}

export interface O8SettingsProjectSummary {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
}

export interface O8SettingsSectionProps {
  readonly projects: ReadonlyArray<O8SettingsProjectSummary>;
}

export interface O8WebFeature {
  readonly id: string;
  readonly sidebarSection?: ComponentType;
  /** Mounted once for as long as the app is open, whatever page shows. */
  readonly host?: ComponentType;
  readonly settingsSection?: ComponentType<O8SettingsSectionProps>;
  readonly useComposerRecipients?: (
    environmentId: EnvironmentId | null,
  ) => ReadonlyArray<O8ComposerRecipient>;
}

export function defineO8WebFeature(feature: O8WebFeature): O8WebFeature {
  return feature;
}
