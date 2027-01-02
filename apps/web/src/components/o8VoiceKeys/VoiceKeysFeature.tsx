import {
  leaveToTranscriptCleanup,
  postProcessEnvironmentTranscript,
  prepareTranscriptCleanup,
  prewarmEnvironmentSpeech,
} from "@oper8/client-runtime/voice-input";
import { scopedThreadKey } from "@oper8/client-runtime/environment";
import type { O8VoiceKeysBridge } from "@oper8/contracts/o8VoiceKeys";
import { resolveSpeechVocabulary } from "@oper8/shared/speech";
import * as Option from "effect/Option";
import { Link, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { getClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { defineO8WebFeature } from "../../o8/webFeature";
import { readAloudController, warmReadAloud } from "../../speech/readAloud";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { readCleanupGrant } from "../../speech/voiceConsent";
import { readAssistantMessageText, readThreadTurnItems } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { threadLinkOrigins } from "../chat/MarkdownThreadLink";
import { toastReadAloudError } from "../chat/ReadAloudButton";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import {
  endSymonCall,
  findHearing,
  isOnSymonCall,
  isTalkingByKey,
  useSymonCall,
} from "../symon/symonCall";
import { useCallSymon } from "../symon/useCallSymon";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { createDictateKey } from "./dictateKey";
import { DictationPill } from "./DictationPill";
import { recordPress, type PressRecording } from "./pressRecording";
import { ReadingPill } from "./ReadingPill";
import { createReadKey } from "./readKey";
import { createSymonKey } from "./symonKey";
import { useVoiceKeysBridge, useVoiceKeysSettings } from "./voiceKeysSettings";
import { writeWords } from "./writeWords";

/** Every recogniser hears the usual spelling. */
const SYMON_WORD = { term: "Symon", aliases: ["Simon"] };
const POLISH_MOST_MS = 10_000;

/** What they switched on to tidy dictated words, or null. */
const readTidying = () => {
  if (readCleanupGrant() === null) return null;
  const { speechCustomWords, speechPostProcessingPrompt, speechCorrectionWord } =
    getClientSettings();
  const cue = speechCorrectionWord.trim();
  return {
    speechCustomWords,
    speechPostProcessingPrompt,
    ...(cue ? { speechCorrectionWord: cue } : {}),
  };
};

type CleanupState = {
  current: ReturnType<typeof prepareTranscriptCleanup> | null;
  cancelled: boolean;
};
const cleanupByRecording = new WeakMap<PressRecording, CleanupState>();
const emptyDraft = { text: "", selection: { start: 0, end: 0 } };

function VoiceKeysHost() {
  const bridge = useVoiceKeysBridge();
  const [{ symon, dictate, read }] = useVoiceKeysSettings();
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- tells the desktop app which keys to watch
  useEffect(() => {
    if (!bridge) return;
    void bridge.configure({ symon, dictate, read }).catch(() => undefined);
    return () =>
      void bridge.configure({ symon: false, dictate: false, read: false }).catch(() => undefined);
  }, [bridge, symon, dictate, read]);
  return bridge && (symon || dictate || read) ? <VoiceKeys bridge={bridge} /> : null;
}

function VoiceKeys({ bridge }: { readonly bridge: O8VoiceKeysBridge }) {
  const gt = useGT();
  const destination = useVoiceTranscriptionDestination();
  const host = Option.getOrNull(usePreparedConnection(usePrimaryEnvironmentId()));
  const call = useCallSymon();

  const record = useStableCallback((isForSymon: boolean) => {
    const { grantId, prepared, device, cloudProvider, localDefaultEnvironmentId } = destination;
    const local =
      device || cloudProvider
        ? null
        : grantId
          ? prepared
          : host?.environmentId === localDefaultEnvironmentId
            ? host
            : null;
    if (local) prewarmEnvironmentSpeech(local, runEnvironmentSpeech, () => true);
    const cleanupState: CleanupState = { current: null, cancelled: false };
    const discardCleanup = () => {
      cleanupState.cancelled = true;
      cleanupState.current?.discard();
    };
    const recording = recordPress(
      host === null
        ? Promise.resolve(null)
        : findHearing(destination, host, {
            readsAlong: true,
            options: ({ speechCustomWords, speechRemoveFillerWords }) => {
              const tidying = isForSymon ? null : readTidying();
              return {
                ...resolveSpeechVocabulary({
                  personal: speechCustomWords,
                  project: isForSymon ? [SYMON_WORD] : [],
                }),
                ...leaveToTranscriptCleanup(speechRemoveFillerWords, tidying),
                ...(tidying?.speechCorrectionWord
                  ? { speechCorrectionWord: tidying.speechCorrectionWord }
                  : {}),
              };
            },
            onText: ({ committed }) => cleanupState.current?.hear(committed),
          }),
    );
    const wrapped: PressRecording = {
      started: recording.started,
      words: () =>
        recording.words().then(
          (words) => {
            if (words.length === 0) discardCleanup();
            return words;
          },
          (error: unknown) => {
            discardCleanup();
            throw error;
          },
        ),
      cancel: () => {
        discardCleanup();
        recording.cancel();
      },
      level: recording.level,
    };
    cleanupByRecording.set(wrapped, cleanupState);
    return wrapped;
  });

  /** The words are tidied while they are still talking, so little is left to do once they stop. */
  const getReadyToTidy = useStableCallback((recording: PressRecording) => {
    const cleanupState = cleanupByRecording.get(recording);
    const tidying = readTidying();
    if (!cleanupState || cleanupState.cancelled || !tidying || host === null) return;
    cleanupState.current = prepareTranscriptCleanup(
      host,
      emptyDraft,
      tidying,
      runEnvironmentSpeech,
      () => readCleanupGrant() !== null,
    );
  });

  const write = useStableCallback(async (words: string, recording: PressRecording) => {
    const cleanupState = cleanupByRecording.get(recording);
    const cleanup = cleanupState?.current ?? null;
    if (cleanupState && cleanup === null) cleanupState.cancelled = true;
    const tidying = readTidying();
    if (!tidying || !host) {
      cleanup?.discard();
      return writeWords(bridge, words);
    }
    let tidied = words;
    try {
      if (cleanup) {
        const polished = await cleanup.process(
          words,
          emptyDraft,
          tidying,
          () => readCleanupGrant() !== null,
          AbortSignal.timeout(POLISH_MOST_MS),
        );
        tidied = (polished ?? words).trim() || words;
      } else {
        const { text } = await runEnvironmentSpeech(
          postProcessEnvironmentTranscript(
            host,
            words,
            emptyDraft,
            tidying,
            () => readCleanupGrant() !== null,
          ),
          { signal: AbortSignal.timeout(POLISH_MOST_MS) },
        );
        tidied = text.trim() || words;
      }
    } catch {
      tidied = words;
    }
    return writeWords(bridge, tidied);
  });

  const router = useRouter();
  const readAnswer = useStableCallback(() => {
    const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
    const settings = getClientSettings().readAloud;
    if (target?.kind !== "server" || settings.provider === "off") return false;
    const { threadRef } = target;
    for (const { item } of readThreadTurnItems(threadRef).toReversed()) {
      if (item.type !== "assistant_message" || item.status !== "completed") continue;
      const text = readAssistantMessageText(threadRef, item.id);
      if (!text?.trim()) continue;
      const id = `${scopedThreadKey(threadRef)}:${item.messageId}`;
      void readAloudController
        .start(id, text, settings, undefined, false, undefined, {
          appOrigins: threadLinkOrigins(threadRef.environmentId),
        })
        .then(() => toastReadAloudError(id, gt`Could not read the answer aloud`));
      return true;
    }
    return false;
  });

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- listens to keys pressed in any app, which the desktop app watches
  useEffect(() => {
    const listening = (isListening: boolean) => {
      void bridge.recording(isListening).catch(() => undefined);
      if (isListening) readAloudController.stop();
    };
    const symon = createSymonKey({ record: () => record(true), call, onHeld: listening });
    const dictate = createDictateKey({
      record: () => record(false),
      write,
      onDictating: getReadyToTidy,
      onListening: (isListening) => {
        // He rests after an answer; now they talk to something else.
        if (isListening && isTalkingByKey()) endSymonCall();
        listening(isListening);
      },
    });
    const read = createReadKey({ selection: bridge.selection, readAnswer });
    const stop = bridge.onKey(({ key, step, inFront }) => {
      if (key === "read") {
        if (step === "down") warmReadAloud(getClientSettings().readAloud);
        if (step !== "tap" || dictate.isListening() || symon.isHeld() || isOnSymonCall()) return;
        if (isTalkingByKey()) {
          const wasSpeaking = useSymonCall.getState().state?.speaking;
          endSymonCall();
          if (wasSpeaking) return;
        }
        dictate.hide();
        read.press(inFront);
      } else if (key === "symon") {
        if (dictate.isListening()) return;
        if (step === "held" || step === "double") dictate.hide();
        symon.onKey(step);
      } else if (dictate.isListening() || (!symon.isHeld() && !isOnSymonCall()))
        dictate.onKey(step);
    });
    return () => {
      stop();
      symon.close();
      dictate.close();
      read.close();
    };
  }, [bridge, record, write, getReadyToTidy, call, readAnswer]);
  return (
    <>
      <DictationPill />
      <ReadingPill />
    </>
  );
}

function VoiceKeysSettingsSection() {
  const gt = useGT();
  const [settings, setSettings] = useVoiceKeysSettings();
  const { provider, speed } = useClientSettings((value) => value.readAloud);
  const speedFormat = new Intl.NumberFormat(useFormattingLocale());
  if (!useVoiceKeysBridge()) return null;
  return (
    <SettingsSection id="voice-keys" title={gt`Keys that work in any app`}>
      <SettingsRow
        title={gt`Right Option talks to Symon`}
        description={gt`Hold it while you talk, let go, and he answers out loud with his free voice. Press it twice to call him and twice to hang up.`}
        control={
          <Switch
            aria-label={gt`Right Option talks to Symon`}
            checked={settings.symon}
            onCheckedChange={(symon) => setSettings((now) => ({ ...now, symon: Boolean(symon) }))}
          />
        }
      />
      <SettingsRow
        title={gt`Right Command reads to you`}
        description={gt`Select text anywhere and press it once. Press it again to stop. With nothing selected in a chat here, it reads the newest answer.`}
        control={
          <Switch
            aria-label={gt`Right Command reads to you`}
            checked={settings.read}
            onCheckedChange={(read) => setSettings((now) => ({ ...now, read: Boolean(read) }))}
          />
        }
      />
      <SettingsRow
        title={gt`Reading voice and speed`}
        description={
          provider === "off"
            ? gt`No voice is chosen yet.`
            : gt`The same as Read aloud in a chat, now at ${{ speed: speedFormat.format(speed) }}×.`
        }
        control={
          <Button
            size="xs"
            variant="outline"
            render={<Link to="/settings/voice" hash="read-aloud" />}
          >
            {gt`Change`}
          </Button>
        }
      />
      <SettingsRow
        title={gt`Fn writes what you say`}
        description={gt`Hold it while you talk, let go, and the words are typed where your cursor is. Press it twice to talk with your hands free, and once to finish. Escape drops it.`}
        control={
          <Switch
            aria-label={gt`Fn writes what you say`}
            checked={settings.dictate}
            onCheckedChange={(dictate) =>
              setSettings((now) => ({ ...now, dictate: Boolean(dictate) }))
            }
          />
        }
      />
    </SettingsSection>
  );
}

export const VoiceKeysWebFeature = defineO8WebFeature({
  id: "o8.voice-keys",
  host: VoiceKeysHost,
  settings: { page: "/settings/voice", section: VoiceKeysSettingsSection },
});
