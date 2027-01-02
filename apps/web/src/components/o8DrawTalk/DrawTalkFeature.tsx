import { thrownErrorMessage } from "@oper8/client-runtime/errors";
import { prewarmEnvironmentSpeech } from "@oper8/client-runtime/voice-input";
import type {
  O8DrawTalkBridge,
  O8DrawTalkEvent,
  O8DrawTalkHearing,
  O8DrawTalkShortcuts,
} from "@oper8/contracts/o8DrawTalk";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import type { SnapShotKeyChord } from "@oper8/contracts/settings";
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
import { putInMessageBox, putMovieInMessageBox, sendMessageBox } from "./drawTalkMessageBox";
import { DEFAULT_RECORD_SHORTCUT, drawTalkBridge, useDrawTalkSettings } from "./drawTalkSettings";
import { drawTalkMessage, movieMessage } from "./matchWords";
import { openScreenMovie, type ScreenMovie } from "./screenMovie";

/** Which shortcuts are ours, as macOS last said. */
const useShortcutsFree = create<O8DrawTalkShortcuts>(() => ({ draw: true, record: true }));

interface Session {
  readonly target: CaptureTarget | null;
  readonly ears: DrawTalkEars | null;
  readonly movie: ScreenMovie | null;
  readonly drawn: PromiseWithResolvers<Extract<O8DrawTalkEvent, { type: "finished" }> | null>;
}

const drop = (session: Session | null) => {
  session?.ears?.cancel();
  session?.movie?.cancel();
  session?.drawn.resolve(null);
};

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
  const [{ enabled, shortcut, recordShortcut = DEFAULT_RECORD_SHORTCUT }] = useDrawTalkSettings();
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Registers the shortcut with macOS, which outlives this page.
  useEffect(() => {
    void bridge
      .configure({
        shortcut: enabled ? shortcut : null,
        recordShortcut: enabled ? recordShortcut : null,
      })
      .then((free) => useShortcutsFree.setState(free))
      .catch(() => undefined);
  }, [bridge, enabled, shortcut, recordShortcut]);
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

  const start = (movieOf: string | null) => {
    drop(session.current);
    readAloudController.stop();
    // Loads the recogniser while the person talks, so the words are there soon after they finish.
    const { localDefaultEnvironmentId, cloudProvider } = destination;
    if (host?.environmentId && host.environmentId === localDefaultEnvironmentId && !cloudProvider)
      prewarmEnvironmentSpeech(host, runEnvironmentSpeech, () => true);
    let recording = false;
    let heard: O8DrawTalkHearing = { state: "starting", level: 0 };
    const hear = (hearing: O8DrawTalkHearing) => {
      heard = hearing;
      void bridge.hearing({ ...hearing, recording }).catch(() => undefined);
    };
    const onCall = isOnSymonCall();
    if (host === null || onCall) hear({ state: "off", level: 0 });
    const next: Session = {
      movie: movieOf
        ? openScreenMovie(movieOf, {
            withVoice: !onCall,
            onRecording: () => {
              recording = true;
              hear(heard);
            },
            onEnded: () => void bridge.start("record").catch(() => undefined),
          })
        : null,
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

  const chatFor = async (first: CaptureTarget | null) => {
    const existing = first ? resolveExistingSnapShotTarget(first, routeThreadRef) : null;
    const target = existing ?? (await newChat());
    if (!target) throw new Error(gt`Add a project first, then try again.`);
    return target;
  };

  const awaitAnswer = (target: CaptureTarget, pictureName: string) => {
    if (speakAnswer) {
      useAwaitedAnswer.setState({ awaited: { target, pictureName } });
      // Loads the voice while the agent works, so the answer is spoken soon after it is written.
      warmReadAloud(voice);
    }
    if (sendAtOnce) sendMessageBox();
  };

  const deliverMovie = async (
    screenMovie: ScreenMovie,
    { target: first, ears, drawn }: Session,
  ) => {
    const marks = drawn.promise.then((drawing) => drawing?.marks ?? []);
    const [{ movie, inMovie }, said] = await Promise.all([
      screenMovie.finish(),
      ears?.finishMovie(marks).catch(() => null) ?? null,
    ]);
    const moments = said?.moments ?? (await marks);
    const text = movieMessage(moments, said?.words ?? [], inMovie, {
      intro:
        (await marks).length > 0
          ? gt`I recorded my screen. Each number is a mark I drew in the movie.`
          : gt`I recorded my screen.`,
      mark: (number) => gt`(mark ${{ number: String(number) }})`,
    });
    const target = await chatFor(first);
    const name = `screen-${randomUUID().slice(0, 6)}`;
    await showChat(target);
    await putMovieInMessageBox(target, movie, name, text);
    awaitAnswer(target, name);
  };

  const deliver = async (ended: Session) => {
    if (ended.movie) return deliverMovie(ended.movie, ended);
    const { target: first, ears, drawn } = ended;
    const words =
      (await ears
        ?.finish(drawn.promise.then((drawing) => drawing?.marks ?? []))
        .catch(() => null)) ?? null;
    const drawing = await drawn.promise;
    if (!drawing) return;
    const target = await chatFor(first);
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
    awaitAnswer(target, pictureName);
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
          title: ended.movie
            ? gt`The recording did not reach your message`
            : gt`The drawing did not reach your message`,
          description: thrownErrorMessage(error, m),
        });
      })
      .finally(() => toastManager.close(toastId));
  };

  const onEvent = useEffectEvent((event: O8DrawTalkEvent) => {
    const now = session.current;
    switch (event.type) {
      case "started":
        return start(event.movieOf);
      case "paused":
        return now?.movie?.pause(event.paused);
      case "finishing":
        if (now) finish(now);
        return;
      case "finished":
        now?.drawn.resolve(event);
        session.current = null;
        return;
      case "cancelled":
      case "failed":
        drop(now);
        session.current = null;
        if (event.type === "failed")
          toastManager.add({
            type: "error",
            title: now?.movie
              ? gt`Could not record the screen`
              : gt`Could not take a picture of the screen`,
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
      drop(session.current);
      session.current = null;
    };
  }, [bridge]);
  return null;
}

function ShortcutRow(props: {
  readonly title: string;
  readonly description: string;
  readonly shortcut: SnapShotKeyChord;
  readonly free: boolean;
  readonly disabled: boolean;
  readonly onChange: (shortcut: SnapShotKeyChord) => void;
}) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const recorder = useSnapShotShortcutRecorder({
    shortcut: props.shortcut,
    disabled: props.disabled,
    allowModifierPairs: false,
    onStart: () => setError(null),
    onError: setError,
    onRecord: (shortcut) => {
      if (!("kind" in shortcut)) props.onChange(shortcut);
    },
  });
  return (
    <SettingsRow
      title={props.title}
      description={
        recorder.hint ??
        error ??
        (props.free || props.disabled
          ? props.description
          : gt`Another app uses this shortcut. Choose a different one.`)
      }
      control={recorder.input}
    />
  );
}

function DrawTalkSettingsSection() {
  const gt = useGT();
  const [settings, setSettings] = useDrawTalkSettings();
  const hasVoice = useClientSettings(({ readAloud }) => readAloud.provider !== "off");
  const free = useShortcutsFree();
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
      <ShortcutRow
        title={gt`Shortcut`}
        description={gt`Starts drawing, and finishes it.`}
        shortcut={settings.shortcut}
        free={free.draw}
        disabled={!settings.enabled}
        onChange={(shortcut) => setSettings((now) => ({ ...now, shortcut }))}
      />
      <ShortcutRow
        title={gt`Record the screen`}
        description={gt`Makes a movie instead, while you click around and talk. Hold Shift and drag to draw. Press the shortcut again and the movie is in your message.`}
        shortcut={settings.recordShortcut ?? DEFAULT_RECORD_SHORTCUT}
        free={free.record}
        disabled={!settings.enabled}
        onChange={(recordShortcut) => setSettings((now) => ({ ...now, recordShortcut }))}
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
