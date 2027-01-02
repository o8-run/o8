import { createO8JobLineAtoms } from "@oper8/client-runtime/state/o8-job-line";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8JobLine } from "@oper8/contracts/o8JobLine";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";

export const o8JobLine = createO8JobLineAtoms(connectionAtomRuntime);

export interface EnvironmentO8JobLine {
  readonly environmentId: EnvironmentId;
  readonly line: O8JobLine;
}

/** The lines of every connected computer that hold jobs. */
export const everyO8JobLineAtom = Atom.make((get) =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap(
    (environmentId): ReadonlyArray<EnvironmentO8JobLine> =>
      (
        AsyncResult.getOrElse(get(o8JobLine.live({ environmentId, input: {} })), () => null)
          ?.lines ?? []
      )
        .filter(({ jobs }) => jobs.length > 0)
        .map((line) => ({ environmentId, line })),
  ),
);
