import type { ProjectId } from "@oper8/contracts/baseSchemas";
import type { ServerProvider } from "@oper8/contracts/server";
import { replaceHiddenModel } from "@oper8/shared/listedModels";
import type { ResolvedProjectSettings } from "@oper8/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@oper8/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

/** The model a new chat in a project gets when nobody chose one. Null when none is set. */
export const projectDefaultModel = Effect.fn("O8.projectDefaultModel")(function* (input: {
  readonly projectId: ProjectId;
  readonly settings: ResolvedProjectSettings["settings"];
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { projectId, settings, providers } = input;
  const models = { settings, providers };
  return resolveNewThreadModelSelection({
    defaultSelection: replaceHiddenModel(models, projectId, settings.defaultModelSelection),
    fallbackSelection: replaceHiddenModel(models, projectId, settings.fallbackModelSelection),
    ...models,
    projectId,
    now: DateTime.toEpochMillis(yield* DateTime.now),
  }).selection;
});
