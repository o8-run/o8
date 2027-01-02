import type { PreparedConnection } from "@oper8/client-runtime/connection";
import {
  getEnvironmentSpeechModels,
  installEnvironmentSpeechModel,
} from "@oper8/client-runtime/voice-input";
import type { EnvironmentSpeechModel, EnvironmentSpeechStatus } from "@oper8/contracts/speech";
import { chooseSetupSpeechModel, speechModelDownloadPercent } from "@oper8/shared/speech";
import { create } from "zustand";

import { getClientSettings } from "../../hooks/useSettings";
import { preferredSpeechLanguages } from "../../speech/preferredSpeechLanguages";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";

const PROGRESS_MS = 1_000;

/**
 * The one download this computer still needs before a Kokoro call can hear the person. Null when
 * nothing is missing, or when only Voice settings can sort it out.
 */
export const useSymonHearing = create<{
  readonly missing: {
    readonly prepared: PreparedConnection;
    readonly model: EnvironmentSpeechModel;
    readonly phase: "needed" | "downloading" | "failed" | "ready";
    readonly percent: number;
  } | null;
}>(() => ({ missing: null }));

export const clearSymonHearing = () => {
  if (useSymonHearing.getState().missing?.phase !== "downloading")
    useSymonHearing.setState({ missing: null });
};

/** Remembers the model the microphone button would fetch too, for the person to say yes to. */
export async function findSymonHearing(
  prepared: PreparedConnection,
  status: Extract<EnvironmentSpeechStatus, { readonly supported: true }>,
) {
  if (useSymonHearing.getState().missing?.phase === "downloading") return;
  const catalog = await runEnvironmentSpeech(getEnvironmentSpeechModels(prepared, true)).catch(
    () => null,
  );
  const choice = chooseSetupSpeechModel(catalog?.models ?? [], {
    selectedModelId: status.modelId,
    intent: getClientSettings().speechLanguage,
    preferred: preferredSpeechLanguages(),
    benchmarkTier: status.benchmarkTier,
  });
  useSymonHearing.setState({
    missing: choice ? { prepared, model: choice.model, phase: "needed", percent: 0 } : null,
  });
}

export async function downloadSymonHearing() {
  const { missing } = useSymonHearing.getState();
  if (!missing || missing.phase === "downloading") return;
  const { prepared, model } = missing;
  const show = (change: Partial<typeof missing>) =>
    useSymonHearing.setState({ missing: { ...missing, ...change } });
  let over = false;
  const follow = async () => {
    const { models } = await runEnvironmentSpeech(getEnvironmentSpeechModels(prepared));
    const downloaded = models.find(({ id }) => id === model.id)?.downloaded;
    if (!over && downloaded !== undefined)
      show({
        phase: "downloading",
        percent: speechModelDownloadPercent(downloaded, Math.max(1, model.size)),
      });
  };
  show({ phase: "downloading", percent: 0 });
  const timer = setInterval(() => void follow().catch(() => undefined), PROGRESS_MS);
  const installed = await runEnvironmentSpeech(
    installEnvironmentSpeechModel(prepared, model.id),
  ).then(
    ({ models }) => models.some(({ id, active }) => id === model.id && active),
    () => false,
  );
  over = true;
  clearInterval(timer);
  show({ phase: installed ? "ready" : "failed" });
}
