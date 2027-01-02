import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { o8ReportWords } from "@oper8/client-runtime/state/o8-customer-reports";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import { AuthSettingsWriteScope } from "@oper8/contracts/auth";
import type {
  O8CustomerReportMoveInput,
  O8ReportSite,
  O8ReportSiteSetInput,
} from "@oper8/contracts/o8CustomerReports";
import * as Redacted from "effect/Redacted";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  defineO8WebFeature,
  type O8SettingsProjectSummary,
  type O8SettingsSectionProps,
} from "../../o8/webFeature";
import { o8CustomerReports } from "../../state/o8CustomerReports";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SavedSwitch } from "../o8/SavedSwitch";
import { SecretInput } from "../settings/SecretInput";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { stackedThreadToast, toastManager } from "../ui/toast";

const ADDRESS_EXAMPLE = "https://example.com/api/reports";

/** How a site is doing, in one plain sentence. */
function useSiteText() {
  const gt = useGT();
  return ({ hasSecret, health }: O8ReportSite): string => {
    if (!hasSecret) return gt`Add the site's secret to start.`;
    switch (health) {
      case "checking":
        return gt`Asking the site.`;
      case "ok":
        return gt`Connected.`;
      case "full":
        return gt`Connected. New reports stay on the site until you go through some of these.`;
      case "wrong-secret":
        return gt`The site does not accept this secret.`;
      case "not-found":
        return gt`There are no reports at this address.`;
      case "moved":
        return gt`The site sends this address somewhere else. Use the address it ends up at.`;
      case "not-public":
        return gt`This address is on a private network, so it is not asked.`;
      case "unreachable":
        return gt`The site did not answer. It is asked again on its own.`;
      case "unclear":
        return gt`The site's answer is not a list of reports.`;
    }
  };
}

function ProjectRows({ project }: { readonly project: O8SettingsProjectSummary }) {
  const { environmentId, id: projectId, title } = project;
  const gt = useGT();
  const m = useMessages();
  const siteText = useSiteText();
  const saved = useEnvironmentQuery(o8CustomerReports.live({ environmentId, input: {} }), m);
  const state = saved.data;
  const allowed = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const setSite = useAtomCommand(o8CustomerReports.setSite, { reportFailure: false });
  const move = useAtomCommand(o8CustomerReports.move, { reportFailure: false });
  // On, with no address yet. The site is saved with its address.
  const [adding, setAdding] = useState(false);
  const site = state?.sites.find((candidate) => candidate.projectId === projectId);
  const on = site?.enabled ?? adding;
  const disabled = state === null || !allowed;
  const closed = (state?.reports ?? []).filter(
    (report) => report.projectId === projectId && report.status === "closed",
  );

  const failed = (error: unknown) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not save customer reports`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  const save = async (change: Omit<O8ReportSiteSetInput, "projectId">) => {
    const result = await setSite({ environmentId, input: { projectId, ...change } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      failed(squashAtomCommandFailure(result));
    }
  };
  const reopen = async (id: O8CustomerReportMoveInput["id"]) => {
    const result = await move({ environmentId, input: { projectId, id, move: "reopen" } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      failed(squashAtomCommandFailure(result));
    }
  };

  return (
    <>
      <SettingsRow
        title={title}
        control={
          <SavedSwitch
            saved={saved}
            read={() => on}
            label={gt`Customer reports for ${{ project: title }}`}
            disabled={disabled}
            onChange={(checked) => {
              setAdding(checked);
              if (site !== undefined) void save({ enabled: checked });
            }}
          />
        }
      />
      {on ? (
        <SettingsRow
          title={gt`Address and secret`}
          status={site === undefined ? undefined : siteText(site)}
        >
          <div className="flex flex-col gap-2 pt-2 pb-3">
            <DraftInput
              dir="ltr"
              size="sm"
              aria-label={gt`Reports address for ${{ project: title }}`}
              placeholder={ADDRESS_EXAMPLE}
              spellCheck={false}
              maxLength={500}
              disabled={disabled}
              value={site?.address ?? ""}
              onCommit={(value) => void save({ address: value.trim() || null })}
            />
            <SecretInput
              dir="ltr"
              size="sm"
              aria-label={gt`Reports secret for ${{ project: title }}`}
              placeholder={gt`The secret this site knows`}
              configured={site?.hasSecret === true}
              disabled={disabled || site === undefined}
              value=""
              onCommit={(value) => {
                if (value.trim() !== "") void save({ secret: Redacted.make(value.trim()) });
              }}
            />
          </div>
        </SettingsRow>
      ) : null}
      {on && closed.length > 0 ? (
        <SettingsRow title={gt`Not a bug`}>
          <ul className="flex flex-col gap-1.5 pt-1 pb-3">
            {closed.map((report) => (
              <li key={report.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate text-muted-foreground" dir="auto">
                  {o8ReportWords(report).title}
                </span>
                <Button size="xs" variant="ghost-muted" onClick={() => void reopen(report.id)}>
                  {gt`Put back`}
                </Button>
              </li>
            ))}
          </ul>
        </SettingsRow>
      ) : null}
    </>
  );
}

function CustomerReportsSettingsSection({ projects }: O8SettingsSectionProps) {
  const gt = useGT();
  if (projects.length === 0) return null;
  return (
    <SettingsSection
      id="customer-reports"
      title={gt`Customer reports`}
      description={gt`What customers of your site say is broken shows on What needs you. Nothing is fixed until you say so.`}
    >
      {projects.map((project) => (
        <ProjectRows key={`${project.environmentId}:${project.id}`} project={project} />
      ))}
    </SettingsSection>
  );
}

export const O8CustomerReportsWebFeature = defineO8WebFeature({
  id: "o8.customer-reports",
  settings: { page: "/settings/inbox", section: CustomerReportsSettingsSection },
});
