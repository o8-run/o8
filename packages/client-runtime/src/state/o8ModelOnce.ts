import type { ModelCapabilities } from "@oper8/contracts/model";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import type { RuntimeMode } from "@oper8/contracts/providerPolicy";
import type { ModelPreferences } from "@oper8/contracts/settings";
import {
  createModelSelection,
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
  modelSelectionsEqual,
  selectableProviderOptionChoices,
} from "@oper8/shared/model";

import { copySorted } from "@oper8/shared/Array";
import { isReasoningSelect } from "../modelTraits.ts";

// A menu on a button, not the picker: a provider with a long catalog shows its first models.
const MODELS_PER_PROVIDER = 12;

/** A model the app's own picker would offer for this chat. */
export interface ModelOnceCandidate {
  readonly instanceId: ModelSelection["instanceId"];
  readonly providerName: string;
  readonly model: string;
  readonly name: string;
  readonly capabilities: ModelCapabilities | null | undefined;
  readonly favorite?: boolean;
  /** Absent when the provider runs in every mode. */
  readonly runtimeModes?: ReadonlyArray<RuntimeMode> | undefined;
}

interface ModelOncePick {
  readonly key: string;
  readonly name: string;
  readonly selection: ModelSelection;
  /** What the chat uses now. */
  readonly current: boolean;
}

export interface ModelOnceModel extends ModelOncePick {
  /** Empty where the model has no effort to choose. */
  readonly efforts: ReadonlyArray<ModelOncePick>;
}

export interface ModelOnceProvider {
  readonly instanceId: ModelSelection["instanceId"];
  /** The one the chat is on. */
  readonly own: boolean;
  readonly name: string;
  readonly models: ReadonlyArray<ModelOnceModel>;
}

function modelChoice(candidate: ModelOnceCandidate, chat: ModelSelection): ModelOnceModel {
  const { instanceId, model, name } = candidate;
  const current = chat.instanceId === instanceId && chat.model === model;
  const selection = current ? chat : createModelSelection(instanceId, model);
  const descriptors = getProviderOptionDescriptors({
    caps: candidate.capabilities ?? {},
    selections: selection.options,
  });
  const effort = descriptors.find(isReasoningSelect);
  const key = JSON.stringify([instanceId, model]);
  const effortNow = getProviderOptionCurrentValue(effort, selection);
  return {
    key,
    name,
    selection,
    current,
    efforts: (effort ? selectableProviderOptionChoices(effort) : []).map(({ id, label }) => ({
      key: JSON.stringify([instanceId, model, id]),
      name: label,
      current: current && id === effortNow,
      selection:
        current && id === effortNow
          ? chat
          : createModelSelection(instanceId, model, [
              ...(selection.options ?? []).filter((option) => option.id !== effort?.id),
              { id: effort!.id, value: id },
            ]),
    })),
  };
}

/** The models that can answer one message of this chat, the chat's own provider first. Empty where none can but its own. */
export function modelOnceChoices(
  candidates: ReadonlyArray<ModelOnceCandidate>,
  chat: { readonly selection: ModelSelection; readonly runtimeMode: RuntimeMode },
): ReadonlyArray<ModelOnceProvider> {
  const { selection, runtimeMode } = chat;
  const providers = new Map<ModelSelection["instanceId"], Array<ModelOnceCandidate>>();
  for (const candidate of candidates) {
    if (candidate.runtimeModes?.includes(runtimeMode) === false) continue;
    const models = providers.get(candidate.instanceId);
    if (models) models.push(candidate);
    else providers.set(candidate.instanceId, [candidate]);
  }
  const isChatModel = ({ instanceId, model }: ModelOnceCandidate) =>
    instanceId === selection.instanceId && model === selection.model;
  const rank = (candidate: ModelOnceCandidate) =>
    isChatModel(candidate) ? 0 : candidate.favorite ? 1 : 2;
  const choices = copySorted(
    [...providers].map(([instanceId, models]) => {
      const kept = new Set(
        copySorted(models, (left, right) => rank(left) - rank(right)).slice(0, MODELS_PER_PROVIDER),
      );
      return {
        instanceId,
        own: instanceId === selection.instanceId,
        name: models[0]!.providerName,
        models: models
          .filter((candidate) => kept.has(candidate))
          .map((candidate) => modelChoice(candidate, selection)),
      };
    }),
    (left, right) => Number(right.own) - Number(left.own),
  );
  // Nothing to choose when the only pick is what the chat already uses.
  return choices.some(({ models }) =>
    models.some(({ current, efforts }) => !current || efforts.length > 1),
  )
    ? choices
    : [];
}

/** Picking what the chat already uses is an ordinary send. */
export const modelOnceFor = (
  picked: ModelSelection,
  chat: ModelSelection,
): ModelSelection | undefined => (modelSelectionsEqual(picked, chat) ? undefined : picked);

/** The phones' model rows, as candidates. */
export const modelOnceCandidates = (
  options: ReadonlyArray<{
    readonly providerLabel: string;
    readonly label: string;
    readonly capabilities: ModelCapabilities | null;
    readonly isLegacy: boolean;
    readonly isUnavailable?: boolean | undefined;
    readonly supportedRuntimeModes?: ReadonlyArray<RuntimeMode> | undefined;
    readonly selection: ModelSelection;
  }>,
  favorites: ModelPreferences["favorites"] | null | undefined,
): ReadonlyArray<ModelOnceCandidate> =>
  options
    .filter(({ isLegacy, isUnavailable }) => !isLegacy && isUnavailable !== true)
    .map(({ selection: { instanceId, model }, ...option }) => ({
      instanceId,
      model,
      providerName: option.providerLabel,
      name: option.label,
      capabilities: option.capabilities,
      favorite:
        favorites?.some((saved) => saved.provider === instanceId && saved.model === model) === true,
      runtimeModes: option.supportedRuntimeModes,
    }));

/** What a native menu reports back is only its row's id. */
export function findModelOnce(
  choices: ReadonlyArray<ModelOnceProvider>,
  key: string,
): ModelSelection | undefined {
  for (const { models } of choices) {
    for (const model of models) {
      const row = model.key === key ? model : model.efforts.find((effort) => effort.key === key);
      if (row) return row.selection;
    }
  }
  return undefined;
}
