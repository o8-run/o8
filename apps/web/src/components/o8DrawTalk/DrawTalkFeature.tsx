import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { prewarmEnvironmentSpeech } from "@oper8/client-runtime/voice-input";
import type { O8DrawTalkBridge, O8DrawTalkEvent } from "@oper8/contracts/o8DrawTalk";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { create } from "zustand";

import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadRouteTarget } from "../../hooks/useThreadRouteTarget";
import { resolveThreadActionProjectRef } from "../../lib/chatThreadActions";
import { readNewThreadProjectRef } from "../../lib/newThreadProject";
import { randomUUID } from "../../lib/utils";
import { defineO8WebFeature } from "../../o8/webFeature";
import { readAloudController, warmReadAloud } from "../../speech/readAloud";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../../threadRoutes";
import { type CaptureTarget, resolveExistingSnapShotTarget } from "../desktop/SnapShotCoordinator";
import { useSnapShotShortcutRecorder } from "../settings/useSnapShotShortcutRecorder";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { callTranscriber, isOnSymonCall } from "../symon/symonCall";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { DrawTalkAnswer, useAwaitedAnswer } from "./DrawTalkAnswer";
import { type DrawTalkEars, openDrawTalkEars } from "./drawTalkEars";
import { putInMessageBox, sendMessageBox } from "./drawTalkMessageBox";
import { drawTalkBridge, useDrawTalkSettings } from "./drawTalkSettings";
import { drawTalkMessage } from "./matchWords";

/** Whether another app holds the shortcut, as macOS last said. */
const useShortcutTaken = create<{ readonly taken: boolean }>(() => ({ taken: false }));

interface Session {
  readonly target: CaptureTarget | null;
  readonly ears: DrawTalkEars | null;
  readonly drawn: PromiseWithResolvers<Extract<O8DrawTalkEvent, { type: "finished" }> | null>;
}

function DrawTalkHost() {
  const bridge = drawTalkBridge();
  const [{ enabled }] = useDrawTalkSettings();
  // Going from a chat to Settings and drawing there still means that chat.
  const route = useThreadRouteTarget();
  const current = route ? (route.kind === "server" ? route.threadRef : route.draftId) : null;
  const [lastTarget, setLastTarget] = useState<CaptureTarget | null>(current);
  if (current && !sameTarget(current, lastTarget)) setLastTarget(current);
  if (!bridge) return null;
  return (
    <>
      <ShortcutRegistration bridge={bridge} />
      {enabled ? <Coordinator bridge={bridge} lastTarget={lastTarget} /> : null}
      <DrawTalkAnswer />
    </>
  );
}

const sameTarget = (a: CaptureTarget | null, b: CaptureTarget | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    typeof a !== "string" &&
    typeof b !== "string" &&
    a.environmentId === b.environmentId &&
    a.threadId === b.threadId);

function ShortcutRegistration({ bridge }: { readonly bridge: O8DrawTalkBridge }) {
  const [{ enabled, shortcut }] = useDrawTalkSettings();
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Registers the shortcut with macOS, which outlives this page.
  useEffect(() => {
    void bridge
      .configure({ shortcut: enabled ? shortcut : null })
      .then((free) => useShortcutTaken.setState({ taken: !free }))
      .catch(() => undefined);
  }, [bridge, enabled, shortcut]);
  return null;
}

function Coordinator({
  bridge,
  lastTarget,
}: {
  readonly bridge: O8DrawTalkBridge;
  readonly lastTarget: CaptureTarget | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [{ sendAtOnce, speakAnswer }] = useDrawTalkSettings();
  const voice = useClientSettings(({ readAloud }) => readAloud);
  const destination = useVoiceTranscriptionDestination();
  const host = Option.getOrNull(usePreparedConnection(usePrimaryEnvironmentId()));
  const {
    activeDraftThread,
    activeThread,
    defaultProjectRef,
    handleNewThread,
    routeThreadRef,
    routeDraftId,
  } = useHandleNewThread();
  const session = useRef<Session | null>(null);

  const start = () => {
    session.current?.ears?.cancel();
    readAloudController.stop();
    // Loads the recogniser while the person talks, so the words are there soon after they finish.
    const { localDefaultEnvironmentId, cloudProvider } = destination;
    if (host?.environmentId && host.environmentId === localDefaultEnvironmentId && !cloudProvider)
      prewarmEnvironmentSpeech(host, runEnvironmentSpeech, () => true);
    const hear = (hearing: Parameters<O8DrawTalkBridge["hearing"]>[0]) =>
      void bridge.hearing(hearing).catch(() => undefined);
    const onCall = isOnSymonCall();
    if (host === null || onCall) hear({ state: "off", level: 0 });
    const next: Session = {
      target: lastTarget,
      ears:
        host === null || onCall
          ? null
          : openDrawTalkEars(() => callTranscriber(destination, host), hear),
      drawn: Promise.withResolvers(),
    };
    session.current = next;
  };

  const newChat = async (): Promise<CaptureTarget | null> => {
    const project = resolveThreadActionProjectRef({
      activeDraftThread,
      activeThread: activeThread ?? undefined,
      defaultProjectRef,
      handleNewThread,
    });
    if (!project) return null;
    return (await handleNewThread(readNewThreadProjectRef(project)))?.draftId ?? null;
  };

  const showChat = async (target: CaptureTarget) => {
    const shown = routeThreadRef ?? routeDraftId ?? null;
    if (sameTarget(shown, target)) return;
    if (typeof target === "string")
      await navigate({ to: "/draft/$draftId", params: buildDraftThreadRouteParams(target) });
    else
      await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
  };

  const deliver = async ({ target: first, ears, drawn }: Session) => {
    const words =
      (await ears
        ?.finish(drawn.promise.then((drawing) => drawing?.marks ?? []))
        .catch(() => null)) ?? null;
    const drawing = await drawn.promise;
    if (!drawing) return;
    const existing = first ? resolveExistingSnapShotTarget(first, routeThreadRef) : null;
    const target = existing ?? (await newChat());
    if (!target) throw new Error(gt`Add a project first, then try again.`);
    const text = drawTalkMessage(drawing.marks, words ?? [], {
      intro:
        drawing.pictures.length > 1
          ? gt`I drew on these pictures. Each number is a mark in them.`
          : gt`I drew on this picture. Each number is a mark in it.`,
      picture: (number) => gt`Picture ${{ number: String(number) }}`,
      wordless: gt`(nothing said)`,
    });
    const pictureName = `drawn-${randomUUID().slice(0, 6)}`;
    await showChat(target);
    await putInMessageBox(target, drawing.pictures, pictureName, text);
    if (speakAnswer) {
      useAwaitedAnswer.setState({ awaited: { target, pictureName } });
      // Loads the voice while the agent works, so the answer is spoken soon after it is written.
      warmReadAloud(voice);
    }
    if (sendAtOnce) sendMessageBox();
  };

  const finish = (ended: Session) => {
    const toastId = toastManager.add({
      type: "loading",
      title: gt`Putting it in your message…`,
      timeout: 0,
    });
    void deliver(ended)
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`The drawing did not reach your message`,
          description: thrownErrorMessage(error, m),
        });
      })
      .finally(() => toastManager.close(toastId));
  };

  const onEvent = useEffectEvent((event: O8DrawTalkEvent) => {
    const now = session.current;
    switch (event.type) {
      case "started":
        return start();
      case "finishing":
        if (now) finish(now);
        return;
      case "finished":
        now?.drawn.resolve(event);
        session.current = null;
        return;
      case "cancelled":
      case "failed":
        now?.ears?.cancel();
        now?.drawn.resolve(null);
        session.current = null;
        if (event.type === "failed")
          toastManager.add({
            type: "error",
            title: gt`Could not take a picture of the screen`,
            description: gt`Nothing was kept. Try again.`,
          });
        return;
      case "needs-permission":
        toastManager.add({
          type: "warning",
          title: gt`Allow Screen Recording to draw on your screen`,
          description: gt`Turn it on in System Settings, then restart the app.`,
        });
    }
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Listens to the desktop app, which owns the shortcut and the drawing surface.
  useEffect(() => {
    const stop = bridge.onEvent((event) => onEvent(event));
    return () => {
      stop();
      session.current?.ears?.cancel();
      session.current?.drawn.resolve(null);
      session.current = null;
    };
  }, [bridge]);
  return null;
}

function DrawTalkSettingsSection() {
  const gt = useGT();
  const [settings, setSettings] = useDrawTalkSettings();
  const hasVoice = useClientSettings(({ readAloud }) => readAloud.provider !== "off");
  const taken = useShortcutTaken((state) => state.taken);
  const [error, setError] = useState<string | null>(null);
  const recorder = useSnapShotShortcutRecorder({
    shortcut: settings.shortcut,
    disabled: !settings.enabled,
    allowModifierPairs: false,
    onStart: () => setError(null),
    onError: setError,
    onRecord: (shortcut) => {
      if (!("kind" in shortcut)) setSettings((now) => ({ ...now, shortcut }));
    },
  });
  if (!drawTalkBridge()) return null;
  return (
    <SettingsSection id="draw-and-talk" title={gt`Draw and talk`}>
      <SettingsRow
        title={gt`Draw on the screen and talk`}
        description={gt`Press the shortcut in any app, draw on what is wrong and say why. Press it again and the marked pictures and your words are in your message. Escape leaves and keeps nothing.`}
        control={
          <Switch
            aria-label={gt`Draw on the screen and talk`}
            checked={settings.enabled}
            onCheckedChange={(enabled) =>
              setSettings((now) => ({ ...now, enabled: Boolean(enabled) }))
            }
          />
        }
      />
      <SettingsRow
        title={gt`Shortcut`}
        description={
          recorder.hint ??
          error ??
          (taken && settings.enabled
            ? gt`Another app uses this shortcut. Choose a different one.`
            : gt`Starts drawing, and finishes it.`)
        }
        control={recorder.input}
      />
      <SettingsRow
        title={gt`Send straight away`}
        description={gt`Sends the message when you finish, without waiting for you to read it.`}
        control={
          <Switch
            aria-label={gt`Send straight away`}
            disabled={!settings.enabled}
            checked={settings.sendAtOnce}
            onCheckedChange={(sendAtOnce) =>
              setSettings((now) => ({ ...now, sendAtOnce: Boolean(sendAtOnce) }))
            }
          />
        }
      />
      <SettingsRow
        title={gt`Read the answer aloud`}
        description={
          hasVoice
            ? gt`Uses your read-aloud voice and leaves out code. Any key or click stops it.`
            : gt`Choose a read-aloud voice in Voice settings first.`
        }
        control={
          <Switch
            aria-label={gt`Read the answer aloud`}
            disabled={!settings.enabled || !hasVoice}
            checked={settings.speakAnswer && hasVoice}
            onCheckedChange={(speakAnswer) =>
              setSettings((now) => ({ ...now, speakAnswer: Boolean(speakAnswer) }))
            }
          />
        }
      />
    </SettingsSection>
  );
}

export const DrawTalkWebFeature = defineO8WebFeature({
  id: "o8.draw-talk",
  host: DrawTalkHost,
  settings: { page: "/settings/voice", section: DrawTalkSettingsSection },
});
