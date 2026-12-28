import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import {
  OPER8_PROJECT_FILE_NAME,
  type Oper8ProjectFile,
  type Oper8ProjectFileScript,
} from "@oper8/contracts/oper8ProjectFile";
import { parseOper8ProjectFile } from "@oper8/shared/oper8ProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<Oper8ProjectFileScript> = [];

export interface Oper8ProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: Oper8ProjectFile | null;
  scripts: ReadonlyArray<Oper8ProjectFileScript>;
  refresh: () => void;
}

export function useOper8ProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): Oper8ProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    OPER8_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseOper8ProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
