import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { isScratchProject } from "@oper8/client-runtime/state/projects";
import { isAtomCommandInterrupted } from "@oper8/client-runtime/state/runtime";
import { AuthAccessWriteScope } from "@oper8/contracts/auth";
import type { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { useProjects, useServerConfigs } from "../../state/entities";
import { o8OutsideApps } from "../../state/o8OutsideApps";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

/** Null while the server hasn't said, and on a server without the limit. */
function useOutsideApps(environmentId: EnvironmentId) {
  const m = useMessages();
  return useEnvironmentQuery(o8OutsideApps.live({ environmentId, input: {} }), m).data;
}

/** Picks which projects apps connected over MCP can see. The one choice holds for all of them. */
function OutsideAppsPicker({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const live = useOutsideApps(environmentId);
  const canChange = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const update = useAtomCommand(o8OutsideApps.update, { label: "oper8 outside apps" });
  const scratchRoot = useServerConfigs().get(environmentId)?.scratchWorkspaceRoot;
  const projects = useProjects()
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        project.isScratch !== true &&
        !isScratchProject(project, scratchRoot),
    )
    .toSorted((a, b) => a.title.localeCompare(b.title));
  if (live === null) return null;

  const seen = live.projects;
  const known = projects.filter((project) => seen?.includes(project.id));
  const save = async (next: ReadonlyArray<ProjectId> | null) => {
    const result = await update({ environmentId, input: { projects: next } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Could not change what connected apps can see`,
        description: thrownErrorMessage(result.cause, m),
      });
    }
  };
  const [only] = known;
  const label =
    seen === null
      ? gt`All projects`
      : only === undefined
        ? gt`No projects`
        : known.length === 1
          ? only.title
          : gt`${{ count: known.length }} projects`;
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="xs" variant="outline" className="max-w-56" disabled={!canChange} />}
        aria-label={gt`Connected apps can see: ${{ projects: label }}`}
      >
        <span className="truncate">{label}</span>
        <ChevronDownIcon aria-hidden className="size-3" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuCheckboxItem
          checked={seen === null}
          onCheckedChange={(checked) => void save(checked ? null : [])}
        >
          {gt`All projects`}
        </MenuCheckboxItem>
        <MenuSeparator />
        {projects.map((project) => (
          <MenuCheckboxItem
            key={project.id}
            checked={seen?.includes(project.id) ?? false}
            onCheckedChange={(checked) =>
              void save(
                checked
                  ? [...known.map(({ id }) => id), project.id]
                  : known.flatMap(({ id }) => (id === project.id ? [] : [id])),
              )
            }
          >
            <span className="truncate">{project.title}</span>
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export function OutsideAppsRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  if (useOutsideApps(environmentId) === null) return null;
  return (
    <SettingsRow
      id="outside-apps"
      title={gt`Connected apps can see`}
      description={gt`Apps connected over MCP, such as a chat bot, see and start chats only in these projects. An agent they talk to keeps to them too, but it can still run commands on this computer.`}
      control={<OutsideAppsPicker environmentId={environmentId} />}
    />
  );
}

/** The same choice in the connect wizard, before the app gets its address. */
export function OutsideAppsLine({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  if (useOutsideApps(environmentId) === null) return null;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{gt`Connected apps can see`}</span>
        <OutsideAppsPicker environmentId={environmentId} />
      </div>
      <p className="text-xs text-muted-foreground">{gt`Holds for every app you connect.`}</p>
    </div>
  );
}
