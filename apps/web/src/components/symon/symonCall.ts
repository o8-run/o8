import {
  createSymonCallSession,
  getEnvironmentSpeechStatus,
  type SymonCallState,
  type VoiceTranscriber,
} from "@oper8/client-runtime/voice-input";
import type { PreparedConnection } from "@oper8/client-runtime/connection";
import { createO8SymonWatch } from "@oper8/client-runtime/state/o8-symon";
import type { O8SymonVoice } from "@oper8/contracts/o8Symon";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { getClientSettings } from "../../hooks/useSettings";
import { readAppleSpeechLocales } from "../../speech/appleSpeech";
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

/**
 * The call with Symon, kept outside his page: it goes on while the person works elsewhere, where
 * he may be opening things for them. An ended call stays until the conversation holds its words.
 */
export const useSymonCall = create<{
  readonly callId: string | null;
  readonly state: SymonCallState | null;
}>(() => ({ callId: null, state: null }));

export const isOnSymonCall = () => session !== null && session.getState().phase !== "ended";

/**
 * Dictation as the person set it up, else what this computer can do by itself: pressing Call is
 * the go-ahead for that, as pressing a microphone is. Null when nothing here can hear yet.
 */
export async function callTranscriber(
  destination: ReturnType<typeof useVoiceTranscriptionDestination>,
  host: PreparedConnection,
): Promise<VoiceTranscriber | null> {
  const silent = {
    getMicrophoneId: () => "",
    onLevel: () => {},
    onError: () => {},
    getTranscriptionOptions: () => {
      const settings = getClientSettings();
      return {
        speechLanguage: settings.speechLanguage,
        speechTranslateToEnglish: false,
        speechCustomWords: settings.speechCustomWords,
        speechRemoveFillerWords: false,
        speechSilenceFiltering: settings.speechSilenceFiltering,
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
  const status =
    prepared === null || destination.device || destination.cloudProvider !== undefined
      ? null
      : await runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared)).catch(() => null);
  const ready =
    prepared !== null &&
    !destination.device &&
    (destination.cloudProvider !== undefined ||
      (status?.supported === true && status.state !== "missing-model"));
  if (ready) {
    const platform = createBrowserVoiceInputPlatform({
      ...silent,
      prepared,
      cloudProvider: destination.cloudProvider,
      cloudModel: destination.cloudModel,
      hasAudioConsent,
      getStreamingEnabled: () => false,
      getPartialText: () => false,
      onText: () => {},
    });
    return {
      prepare: (options) => {
        const words = platform.transcriber.prepare(options);
        // The call records by itself, so nothing here waits for a recording to stream.
        platform.cancelRecording();
        return words;
      },
    };
  }
  if ((grantId && !destination.device) || readAppleSpeechLocales().length === 0) {
    if (prepared !== null && status?.supported) await findSymonHearing(prepared, status);
    return null;
  }
  return createAppleSpeechVoiceInputPlatform({ ...silent, hasAudioConsent }).transcriber;
}

export function startSymonCall(input: {
  readonly prepared: PreparedConnection;
  readonly voice: O8SymonVoice;
  readonly destination: ReturnType<typeof useVoiceTranscriptionDestination>;
  readonly showCanvas: () => Promise<void>;
  readonly onRead: (seq: number) => void;
}) {
  if (isOnSymonCall()) return;
  const { prepared } = input;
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
        transcriber: await callTranscriber(input.destination, prepared),
      }),
  });
  session = call;
  const publish = () => {
    if (session === call) useSymonCall.setState({ callId, state: call.getState() });
  };
  call.subscribe(publish);
  publish();
  void call.start();
}

export const endSymonCall = () => void session?.end();
export const muteSymonCall = (muted: boolean) => session?.setMuted(muted);
export const answerSymon = (yes: boolean) => session?.answer(yes);
export const interruptSymon = () => session?.interrupt();
export const readSymonCallLevels = () => session?.levels() ?? Promise.resolve(null);

/** His voice asks his brain in words of its own; those are not the person's messages. */
export const isSymonCallRequest = (messageId: string) => session?.isOwnRequest(messageId) ?? false;

/** Lets go of an ended call, once its words are in the conversation or its notice is dismissed. */
export function clearSymonCall() {
  if (isOnSymonCall()) return;
  clearSymonHearing();
  useSymonCall.setState({ callId: null, state: null });
}
