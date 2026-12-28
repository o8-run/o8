import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { executeAtomQuery, runAtomCommand } from "@oper8/client-runtime/state/runtime";

import { appAtomRegistry } from "./rpc/atomRegistry";
import { O8_NOTES_FILE, useRightPanelStore } from "./rightPanelStore";
import { projectEnvironment } from "./state/projects";

/** Opens the repo's `o8.md` in the thread's right panel. A repo without notes gets an empty file. */
export function openRepoNotes(threadRef: ScopedThreadRef, workspaceRoot: string) {
  const target = {
    environmentId: threadRef.environmentId,
    input: { cwd: workspaceRoot, relativePath: O8_NOTES_FILE },
  };
  void executeAtomQuery(appAtomRegistry, projectEnvironment.readFile(target), {
    label: "Read repo notes",
    reportFailure: false,
    refresh: true,
  })
    .then((read) =>
      read._tag === "Success" && read.value.exists === false
        ? runAtomCommand(
            appAtomRegistry,
            projectEnvironment.writeFile,
            { ...target, input: { ...target.input, contents: "# Notes\n\n" } },
            { label: "Create repo notes", reportFailure: false },
          )
        : undefined,
    )
    .finally(() => useRightPanelStore.getState().openNotes(threadRef));
}
