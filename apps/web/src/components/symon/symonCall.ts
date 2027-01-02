import {
  createSymonCallSession,
  getEnvironmentSpeechStatus,
  type SymonCallEars,
  type SymonCallFailure,
  type SymonCallState,
  type VoiceTranscriber,
} from "@oper8/client-runtime/voice-input";
import type { PreparedConnection } from "@oper8/client-runtime/connection";
import { createO8SymonWatch } from "@oper8/client-runtime/state/o8-symon";
import type { O8SymonVoice } from "@oper8/contracts/o8Symon";
import type { SpeechTranscriptionOptions } from "@oper8/contracts/speech";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { getClientSettings } from "../../hooks/useSettings";
import { readAppleSpeechLocales } from "../../speech/appleSpeech";
import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import {
  createAppleSpeechVoiceInputPlatform,
  createBrowserVoiceInputPlatform,
} from "../../speech/browserVoiceInput";
import { readAloudController } from "../../speech/readAloud";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import type { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { bindAudioGrant } from "../../speech/voiceConsent";
import { o8Symon } from "../../state/o8Symon";
import { clearSymonHearing, findSymonHearing } from "./symonHearing";
import { openSymonKokoroLine } from "./symonKokoroLine";
import { openSymonLiveLine } from "./symonLiveLine";

type Session = ReturnType<typeof createSymonCallSession>;

/** False where the page may not use a microphone, such as over plain HTTP. */
export const SYMON_CALL_AVAILABLE =
  typeof RTCPeerConnection !== "undefined" &&
  typeof navigator !== "undefined" &&
  navigator.mediaDevices?.getUserMedia !== undefined;

let session: Session | null = null;
let keyEars: SymonCallEars | null = null;

/**
 * The call with Symon, kept outside his page: it goes on while the person works elsewhere, where
 * he may be opening things for them. An ended call stays until the conversation holds its words.
 */
export const useSymonCall = create<{
  readonly callId: string | null;
  readonly state: SymonCallState | null;
  /** They hold a key while they talk. Between two presses nothing listens, and it ends by itself. */
  readonly byKey: boolean;
}>(() => ({ callId: null, state: null, byKey: false }));

const goesOn = () => session !== null && session.getState().phase !== "ended";

/** On a call whose microphone stays open. */
export const isOnSymonCall = () => goesOn() && !useSymonCall.getState().byKey;
export const isTalkingByKey = () => goesOn() && useSymonCall.getState().byKey;

/** How this computer turns speech into words, for one recording at a time. */
export type Hearing = (recording: {
  readonly onLevel: (level: number) => void;
  readonly onError: () => void;
}) => ReturnType<typeof createAppleSpeechVoiceInputPlatform>;

/** Environments that could hear when last asked. */
const canHear = new WeakSet<PreparedConnection>();

/** Asks each time, but only waits for the first yes: a busy server must not hold up the microphone. */
async function askHearing(prepared: PreparedConnection) {
  const asked = runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared)).then(
    (status) => {
      const ready = status.supported && status.state !== "missing-model";
      if (ready) canHear.add(prepared);
      else canHear.delete(prepared);
      return { ready, status };
    },
    () => ({ ready: false, status: null }),
  );
  return canHear.has(prepared) ? { ready: true, status: null } : asked;
}

/**
 * Dictation as the person set it up, else what this computer can do by itself: pressing Call is
 * the go-ahead for that, as pressing a microphone is. Null when nothing here can hear yet.
 */
export async function findHearing(
  destination: ReturnType<typeof useVoiceTranscriptionDestination>,
  host: PreparedConnection,
  how: {
    /** Reads along while they talk, so the words are there soon after they stop. */
    readonly readsAlong: boolean;
    readonly options?: (
      settings: ReturnType<typeof getClientSettings>,
    ) => Partial<SpeechTranscriptionOptions>;
    readonly onText?: (text: { readonly committed: string; readonly tentative: string }) => void;
  },
): Promise<Hearing | null> {
  const shared = {
    getMicrophoneId: chooseRecordingMicrophone,
    getTranscriptionOptions: () => {
      const settings = getClientSettings();
      return {
        speechLanguage: settings.speechLanguage,
        speechTranslateToEnglish: false,
        speechCustomWords: settings.speechCustomWords,
        speechRemoveFillerWords: false,
        speechSilenceFiltering: settings.speechSilenceFiltering,
        ...how.options?.(settings),
      };
    },
  };
  const { grantId } = destination;
  const hasAudioConsent = grantId ? bindAudioGrant(grantId) : () => true;
  const prepared = grantId
    ? destination.prepared
    : destination.localDefaultEnvironmentId === host.environmentId
      ? host
      : null;
  const here =
    prepared === null || destination.device || destination.cloudProvider !== undefined
      ? null
      : await askHearing(prepared);
  if (
    prepared !== null &&
    !destination.device &&
    (destination.cloudProvider !== undefined || here?.ready)
  )
    return (recording) =>
      createBrowserVoiceInputPlatform({
        ...shared,
        ...recording,
        prepared,
        cloudProvider: destination.cloudProvider,
        cloudModel: destination.cloudModel,
        hasAudioConsent,
        getStreamingEnabled: () => how.readsAlong,
        getPartialText: () => how.onText !== undefined,
        onText: how.onText ?? (() => {}),
      });
  if ((grantId && !destination.device) || readAppleSpeechLocales().length === 0) {
    if (prepared !== null && here?.status?.supported) await findSymonHearing(prepared, here.status);
    return null;
  }
  return (recording) =>
    createAppleSpeechVoiceInputPlatform({ ...shared, ...recording, hasAudioConsent });
}

/** The same, for a client that records by itself. */
export async function callTranscriber(
  destination: ReturnType<typeof useVoiceTranscriptionDestination>,
  host: PreparedConnection,
): Promise<VoiceTranscriber | null> {
  const hearing = await findHearing(destination, host, { readsAlong: false });
  const platform = hearing?.({ onLevel: () => {}, onError: () => {} });
  if (!platform) return null;
  return {
    prepare: (options) => {
      const words = platform.transcriber.prepare(options);
      // Nothing here waits for a recording to stream.
      platform.cancelRecording();
      return words;
    },
  };
}

export function startSymonCall(input: {
  readonly prepared: PreparedConnection;
  readonly voice: O8SymonVoice;
  readonly destination: ReturnType<typeof useVoiceTranscriptionDestination>;
  readonly showCanvas: () => Promise<void>;
  readonly onRead: (seq: number) => void;
  /** They hold a key while they talk. Null ears: nothing here can hear, and the call says so. */
  readonly byKey?: { readonly ears: SymonCallEars | null } | undefined;
}) {
  if (isOnSymonCall()) return;
  // Calling him goes further than the key does.
  if (goesOn()) void session?.end();
  const { prepared, byKey } = input;
  // One voice at a time.
  readAloudController.stop();
  clearSymonHearing();
  const callId = randomUUID();
  const call = createSymonCallSession({
    prepared,
    run: (effect, signal) => runEnvironmentSpeech(effect, signal && { signal }),
    voice: input.voice,
    watch: () =>
      createO8SymonWatch(
        appAtomRegistry,
        o8Symon.live({ environmentId: prepared.environmentId, input: {} }),
      ),
    newId: randomUUID,
    callId,
    onRead: input.onRead,
    showCanvas: input.showCanvas,
    showsQuestions: true,
    openLive: openSymonLiveLine,
    openLocal: async (handlers) =>
      openSymonKokoroLine({
        ...handlers,
        prepared,
        hears: byKey?.ears ?? (await callTranscriber(input.destination, prepared)),
      }),
  });
  session = call;
  keyEars = byKey?.ears ?? null;
  const publish = () => {
    if (session === call)
      useSymonCall.setState({ callId, state: call.getState(), byKey: byKey !== undefined });
  };
  call.subscribe(publish);
  publish();
  void call.start();
}

export const endSymonCall = (failure?: SymonCallFailure) => void session?.end(failure);
export const muteSymonCall = (muted: boolean) => session?.setMuted(muted);
export const answerSymon = (yes: boolean) => session?.answer(yes);
export const interruptSymon = () => session?.interrupt();
export const readSymonCallLevels = async () => {
  const levels = (await session?.levels()) ?? null;
  // The key hears them already while the line opens or he is still busy.
  return keyEars ? { mic: keyEars.level(), symon: levels?.symon ?? 0 } : levels;
};

/** His voice asks his brain in words of its own; those are not the person's messages. */
export const isSymonCallRequest = (messageId: string) => session?.isOwnRequest(messageId) ?? false;

/** Lets go of an ended call, once its words are in the conversation or its notice is dismissed. */
export function clearSymonCall() {
  if (goesOn()) return;
  clearSymonHearing();
  useSymonCall.setState({ callId: null, state: null, byKey: false });
}
