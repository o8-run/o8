import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@oper8/client-runtime/state/runtime";
import {
  isO8ReviewerModelEligible,
  O8_REVIEW_LOOP_ALLOWED_DRIVERS,
  O8_REVIEW_LOOP_DEFAULT_MAX_ROUNDS,
  type O8HeldArea,
  type O8ReviewLoopSetProjectInput,
} from "@oper8/contracts/o8ReviewLoop";
import type { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import { createModelSelection, pickModelSelection } from "@oper8/shared/model";
import { resolveProjectScripts } from "@oper8/shared/projectScripts";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { openCommandPalette } from "../../commandPaletteBus";
import {
  defineO8WebFeature,
  type O8SettingsProjectSummary,
  type O8SettingsSectionProps,
} from "../../o8/webFeature";
import {
  deriveProviderInstanceEntries,
  NO_PROVIDER_MODEL_SELECTION,
} from "../../providerInstances";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { o8ReviewLoop } from "../../state/o8ReviewLoop";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ComposerEffortColumn, describeComposerEffort } from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { ModelEsque } from "../chat/providerIconUtils";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "../settings/settingsLayout";
import { useScopedSettings } from "../settings/useScopedSettings";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SavedSwitch } from "./SavedSwitch";

const ROUNDS = [1, 2, 3, 4, 5] as const;
const TEST_EXAMPLE = "npm test";
const PATH_EXAMPLE = "src/emails";
const NO_TEST = "none";
const OWN_TEST = "own";
const MODEL_TRIGGER_STATES = "data-popup-open:bg-accent data-popup-open:text-foreground";

/** The one command that tests a change before it merges: a saved action, or one typed here. */
function TestCommandRow(props: {
  readonly project: O8SettingsProjectSummary;
  readonly command: string | null;
  readonly onChange: (testCommand: string | null) => void;
}) {
  const gt = useGT();
  const { project, command, onChange } = props;
  const [typing, setTyping] = useState(false);
  const config = useServerConfigs().get(project.environmentId);
  const actions = (
    config === undefined ? project.scripts : resolveProjectScripts(config.settings, project)
  ).filter((script) => !script.runOnWorktreeCreate && script.runOnSettle !== true);
  const saved = actions.find((script) => script.command === command);
  const chosen =
    typing || (command !== null && saved === undefined) ? OWN_TEST : (saved?.id ?? NO_TEST);
  const label =
    chosen === OWN_TEST ? gt`Your own command` : (saved?.name ?? gt({ context: "test" })`None`);
  return (
    <SettingsRow
      title={gt`Test before it merges`}
      description={gt`Runs on a change that passed its review, together with the newest version of the project, in a copy that is thrown away after. If it fails, the change goes back to its author.`}
      control={
        <Select
          value={chosen}
          onValueChange={(value) => {
            setTyping(value === OWN_TEST);
            if (value === OWN_TEST) return;
            onChange(actions.find((script) => script.id === value)?.command ?? null);
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Test for ${{ project: project.title }}`}>
            <SelectValue>{label}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value={NO_TEST}>
              {gt({ context: "test" })`None`}
            </SelectItem>
            {actions.map((script) => (
              <SelectItem hideIndicator key={script.id} value={script.id}>
                {script.name}
              </SelectItem>
            ))}
            <SelectItem hideIndicator value={OWN_TEST}>
              {gt`Your own command`}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    >
      {chosen === OWN_TEST ? (
        <div className="pt-2 pb-3">
          <DraftInput
            dir="ltr"
            size="sm"
            className="w-full"
            aria-label={gt`Test command for ${{ project: project.title }}`}
            placeholder={TEST_EXAMPLE}
            spellCheck={false}
            value={command ?? ""}
            onCommit={(value) => {
              setTyping(false);
              onChange(value.trim() || null);
            }}
          />
        </div>
      ) : null}
    </SettingsRow>
  );
}

function AlwaysWaitsRow(props: {
  readonly off: ReadonlyArray<string>;
  readonly paths: ReadonlyArray<string>;
  readonly onChange: (change: Pick<O8ReviewLoopSetProjectInput, "areasOff" | "heldPaths">) => void;
}) {
  const gt = useGT();
  const { off, paths, onChange } = props;
  const [draft, setDraft] = useState("");
  const areas: ReadonlyArray<{ readonly id: O8HeldArea; readonly label: string }> = [
    { id: "sign-in", label: gt`Sign-in and permissions` },
    { id: "payments", label: gt`Payments` },
    { id: "database", label: gt`Database` },
    { id: "release", label: gt`Releases and deploys` },
    { id: "tests", label: gt`Tests removed or switched off` },
  ];
  const add = () => {
    const path = draft.trim();
    setDraft("");
    if (path !== "" && !paths.includes(path)) onChange({ heldPaths: [...paths, path] });
  };
  return (
    <SettingsRow
      title={gt`Always waits for you`}
      description={gt`A change that touches one of these never merges on its own, even when everything passed.`}
    >
      <div className="flex flex-col gap-2.5 pt-3 pb-3">
        {areas.map(({ id, label }) => (
          <label key={id} className="flex items-center justify-between gap-2 text-sm">
            {label}
            <Switch
              size="sm"
              checked={!off.includes(id)}
              onCheckedChange={(checked) =>
                onChange({
                  areasOff: areas
                    .map((area) => area.id)
                    .filter((area) => (area === id ? !checked : off.includes(area))),
                })
              }
            />
          </label>
        ))}
        {paths.map((path) => (
          <div key={path} className="flex items-center justify-between gap-2 text-sm">
            <span dir="ltr" className="min-w-0 truncate">
              {path}
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Remove ${{ path }}`}
              onClick={() => onChange({ heldPaths: paths.filter((other) => other !== path) })}
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <Input
            dir="ltr"
            size="sm"
            aria-label={gt`File or folder that always waits`}
            placeholder={gt`A file or folder, like ${{ example: PATH_EXAMPLE }}`}
            spellCheck={false}
            maxLength={500}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={draft.trim() === ""}>
            {gt`Add`}
          </Button>
        </form>
      </div>
    </SettingsRow>
  );
}

function ReviewLoopRows({ project }: { readonly project: O8SettingsProjectSummary }) {
  const { environmentId, id: projectId, title } = project;
  const gt = useGT();
  const m = useMessages();
  const scopedSettings = useScopedSettings();
  const state = useEnvironmentQuery(o8ReviewLoop.live({ environmentId, input: { open: true } }), m);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const setProject = useAtomCommand(o8ReviewLoop.setProject, {
    label: "oper8 review loop setting",
  });
  const settings = state.data?.projects.find((project) => project.projectId === projectId);
  const enabled = settings?.enabled ?? false;
  const maxRounds = settings?.maxRounds ?? O8_REVIEW_LOOP_DEFAULT_MAX_ROUNDS;
  const reviewer = settings?.reviewerModel ?? null;

  const eligibleProviders = providers
    .filter((provider) => O8_REVIEW_LOOP_ALLOWED_DRIVERS.has(provider.driver))
    .map((provider) => ({
      ...provider,
      models: provider.models.filter((model) => isO8ReviewerModelEligible(provider, model)),
    }))
    .filter((provider) => provider.models.length > 0);
  const instanceEntries = deriveProviderInstanceEntries(eligibleProviders);
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<ModelEsque>>(
    instanceEntries.map((entry) => [
      entry.instanceId,
      entry.models.map((model): ModelEsque => ({
        slug: model.slug,
        name: model.name,
        ...(model.shortName ? { shortName: model.shortName } : {}),
        ...(model.subProvider ? { subProvider: model.subProvider } : {}),
        ...(model.aliases ? { aliases: model.aliases } : {}),
        ...(model.badge ? { badge: model.badge } : {}),
        ...(model.isDefault !== undefined ? { isDefault: model.isDefault } : {}),
        ...(model.isLegacy !== undefined ? { isLegacy: model.isLegacy } : {}),
      })),
    ]),
  );

  const selectedEntry =
    reviewer === null
      ? undefined
      : instanceEntries.find(
          (entry) =>
            entry.instanceId === reviewer.instanceId &&
            entry.models.some((model) => model.slug === reviewer.model),
        );
  const effectiveReviewer = selectedEntry === undefined ? null : reviewer;
  const fallbackEntry =
    instanceEntries.find((entry) => entry.enabled && entry.installed) ?? instanceEntries[0];
  const fallbackModel =
    fallbackEntry?.models.find((model) => model.isDefault)?.slug ??
    fallbackEntry?.models[0]?.slug ??
    "";
  const shownSelection =
    effectiveReviewer ??
    (fallbackEntry && fallbackModel
      ? createModelSelection(fallbackEntry.instanceId, fallbackModel)
      : NO_PROVIDER_MODEL_SELECTION);
  const activeEntry =
    selectedEntry ??
    instanceEntries.find((entry) => entry.instanceId === shownSelection.instanceId);

  const save = async (change: Omit<O8ReviewLoopSetProjectInput, "projectId">) => {
    const result = await setProject({
      environmentId,
      input: { projectId, ...change },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not save the review loop`,
          description: thrownErrorMessage(error, m) ?? String(error),
        }),
      );
    }
  };

  const traitsInput: TraitsSelectionInput | null =
    activeEntry && shownSelection.model
      ? {
          provider: activeEntry.driverKind,
          instanceId: shownSelection.instanceId,
          models: activeEntry.models,
          model: shownSelection.model,
          modelOptions: effectiveReviewer?.options ?? [],
          allowPromptInjectedEffort: false,
          includePlanAgent: false,
          onModelOptionsChange: (options) =>
            void save({
              reviewerModel: createModelSelection(
                shownSelection.instanceId,
                shownSelection.model,
                options,
              ),
            }),
        }
      : null;
  const effort = describeComposerEffort(
    effectiveReviewer !== null ? traitsInput : null,
    scopedSettings.effortDisplay,
    "sm",
    m,
  );

  return (
    <>
      <SettingsRow
        title={title}
        control={
          <SavedSwitch
            saved={state}
            read={() => enabled}
            label={gt`Review pull requests in ${{ project: title }}`}
            onChange={(checked) => void save({ enabled: checked })}
          />
        }
      />
      {enabled ? (
        <>
          <SettingsRow
            title={gt`Reviewer`}
            resetAction={
              effectiveReviewer !== null ? (
                <SettingResetButton
                  ariaLabel={gt`Reset reviewer to Another model`}
                  onClick={() => void save({ reviewerModel: null })}
                />
              ) : null
            }
            control={
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={shownSelection.instanceId}
                model={shownSelection.model}
                lockedProvider={null}
                instanceEntries={instanceEntries}
                modelOptionsByInstance={modelOptionsByInstance}
                isComposerOwned={false}
                popupAlign="end"
                disabled={instanceEntries.length === 0}
                triggerClassName={cn(
                  "group/model-trigger",
                  MODEL_TRIGGER_STATES,
                  SETTINGS_PICKER_TRIGGER_CLASSNAME,
                )}
                settingLabel={gt`Reviewer`}
                triggerSuffix={effort.suffix}
                triggerDetail={effort.detail}
                effortColumn={<ComposerEffortColumn traits={traitsInput} />}
                {...(effectiveReviewer === null ? { triggerLabel: gt`Another model` } : {})}
                onInstanceModelChange={(instanceId, model) => {
                  void save({
                    reviewerModel: pickModelSelection(effectiveReviewer, instanceId, model),
                  });
                }}
              />
            }
          />
          <TestCommandRow
            project={project}
            command={settings?.testCommand ?? null}
            onChange={(testCommand) => void save({ testCommand })}
          />
          {settings?.testCommand == null ? null : (
            <SettingsRow
              title={gt`Break it on purpose`}
              description={gt`Once the test passed, one or two small mistakes go into a copy that is thrown away. If the test still passes there, the author has to add a test that catches them.`}
              control={
                <Switch
                  aria-label={gt`Break it on purpose in ${{ project: title }}`}
                  checked={settings.breaks !== false}
                  onCheckedChange={(checked) => void save({ breaks: Boolean(checked) })}
                />
              }
            />
          )}
          <SettingsRow
            title={gt`Merge on its own`}
            description={gt`Merges without asking you once another model passed it and its checks and test did too. What nothing tested, drafts, other people's pull requests and changes that add an outside package still wait for you.`}
            control={
              <Switch
                aria-label={gt`Merge what passes in ${{ project: title }} without asking`}
                checked={settings?.autoMerge ?? false}
                onCheckedChange={(checked) => void save({ autoMerge: Boolean(checked) })}
              />
            }
          />
          {settings?.autoMerge ? (
            <AlwaysWaitsRow
              off={settings.areasOff ?? []}
              paths={settings.heldPaths ?? []}
              onChange={(change) => void save(change)}
            />
          ) : null}
          <SettingsRow
            title={gt`Lock the main branch`}
            description={gt`Agents can't merge or push to the main branch themselves. A change gets there when its review passed, or when you say yes to that one on a card. In a shell, only Claude is stopped.`}
            control={
              <Switch
                aria-label={gt`Lock the main branch of ${{ project: title }}`}
                checked={settings?.mergeLock ?? false}
                onCheckedChange={(checked) => void save({ mergeLock: Boolean(checked) })}
              />
            }
          />
          <SettingsRow
            title={gt`Before and after pictures`}
            description={gt`When a change to a web page passed its review and waits for you, the reviewer runs the project in a copy that is thrown away after, and takes pictures of what looks different.`}
            control={
              <Switch
                aria-label={gt`Take pictures of web changes in ${{ project: title }}`}
                checked={settings?.pictures !== false}
                onCheckedChange={(checked) => void save({ pictures: Boolean(checked) })}
              />
            }
          />
          <SettingsRow
            title={gt`Rounds`}
            description={gt`How many times a pull request can go back for fixes.`}
            control={
              <Select
                value={String(maxRounds)}
                onValueChange={(value) => void save({ maxRounds: Number(value) })}
              >
                <SelectTrigger size="sm" aria-label={gt`Rounds`}>
                  <SelectValue>{String(maxRounds)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {ROUNDS.map((rounds) => (
                    <SelectItem hideIndicator key={rounds} value={String(rounds)}>
                      {String(rounds)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        </>
      ) : null}
    </>
  );
}

/** oper8's review loop switch for every project. Off by default. */
function O8ReviewLoopSettings(props: O8SettingsSectionProps) {
  const gt = useGT();
  return (
    <SettingsSection
      id="review-loop"
      title={gt`Review loop`}
      description={gt`When an agent opens a pull request, another model reviews it and the agent fixes what it finds. You approve the merge, unless you let a project merge on its own.`}
    >
      {props.projects.length === 0 ? (
        <SettingsRow
          title={<T>No projects yet</T>}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => openCommandPalette({ open: "add-project" })}
            >
              <PlusIcon />
              <T>Add project</T>
            </Button>
          }
        />
      ) : null}
      {props.projects.map((project) => (
        <ReviewLoopRows key={`${project.environmentId}:${project.id}`} project={project} />
      ))}
    </SettingsSection>
  );
}

export const O8ReviewLoopWebFeature = defineO8WebFeature({
  id: "o8.review-loop",
  settings: { page: "/settings/review-loop", section: O8ReviewLoopSettings },
});
