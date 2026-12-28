import { isScratchProject } from "@oper8/client-runtime/state/projects";
import { useProjects, useServerConfigs } from "../../state/entities";
import { O8SettingsSections } from "../../o8/webExtensions";
import { SettingsPageContainer } from "../settings/settingsLayout";
import { O8ReviewLoopSettings } from "./O8ReviewLoopSettings";

/** Settings → oper8: the review loop, ledgers and the other features that are oper8's own. */
export function O8SettingsPanel() {
  const serverConfigs = useServerConfigs();
  const projects = useProjects()
    .filter(
      (project) =>
        project.isScratch !== true &&
        !isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
    )
    .toSorted((a, b) => a.title.localeCompare(b.title));
  return (
    <SettingsPageContainer>
      <O8ReviewLoopSettings projects={projects} />
      <O8SettingsSections projects={projects} />
    </SettingsPageContainer>
  );
}
