import {
  O8DrawTalkConfig,
  type O8DrawTalkEvent,
  O8DrawTalkHearing,
  O8DrawTalkMode,
  O8DrawTalkShortcuts,
} from "@oper8/contracts/o8DrawTalk";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  O8_DRAW_TALK_CONFIGURE_CHANNEL,
  O8_DRAW_TALK_EVENT_CHANNEL,
  O8_DRAW_TALK_HEARING_CHANNEL,
  O8_DRAW_TALK_START_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import { toElectronAccelerator } from "../snapShot/snapShot.ts";
import { holdBackgroundThrottlingOff } from "../window/backgroundThrottling.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { beginDrawTalk, type SurfaceInput } from "./drawTalkSession.ts";
import { type MacScreen, openMacScreen } from "./macScreen.ts";
import { beginRecording } from "./recordSession.ts";
import { openDrawTalkSurface } from "./surface.ts";

/** A surface nobody closes would keep the screen covered and the microphone open. */
const LONGEST = "10 minutes";
/** How often a recording checks the keys: fast enough that the pen is there when the hand is. */
const LOOK_EVERY = "40 millis";

/** Held only while drawing, as a recording leaves every key to the app in front: the surface never has the keyboard, so these keys reach it from anywhere. */
const KEYS: ReadonlyArray<readonly [string, SurfaceInput]> = [
  ["Escape", { type: "leave" }],
  ["Return", { type: "finish" }],
  ["Enter", { type: "finish" }],
  ["CommandOrControl+Z", { type: "undo" }],
  ["Backspace", { type: "clear" }],
];

type Session = Pick<
  ReturnType<typeof beginDrawTalk>,
  "receive" | "leave" | "fail" | "screenMoved" | "hearing"
>;

/** Draw on the screen and talk: the pictures and marks go to the main page, which does the listening. */
export const installDrawTalk = Effect.fn("desktop.o8DrawTalk.install")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin") return;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const windows = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
  const run = Effect.runForkWith(yield* Effect.context<never>());

  let session: Session | null = null;
  let screen: Promise<MacScreen> | null = null;
  const shortcuts: Record<O8DrawTalkMode, string | null> = { draw: null, record: null };

  const begin = (main: Electron.BrowserWindow, mode: O8DrawTalkMode) => {
    const keys = mode === "draw" ? KEYS : [];
    const { webContents } = main;
    const emit = (event: O8DrawTalkEvent) => {
      if (event.type === "finishing") run(desktopWindow.activate.pipe(Effect.ignoreCause));
      if (!webContents.isDestroyed()) webContents.send(O8_DRAW_TALK_EVENT_CHANNEL, event);
      if (event.type === "finished" || event.type === "cancelled" || event.type === "failed")
        close();
    };
    const lost = () => current.leave();
    const timer = run(
      Effect.sleep(LONGEST).pipe(
        Effect.andThen(Effect.sync(() => current.receive({ type: "finish" }))),
      ),
    );
    const appChanged = Electron.systemPreferences.subscribeWorkspaceNotification(
      "NSWorkspaceDidActivateApplicationNotification",
      () => current.screenMoved(),
    );
    let looking: Fiber.Fiber<unknown> | null = null;
    const release = () => {
      looking?.interruptUnsafe();
      for (const [key] of keys) Electron.globalShortcut.unregister(key);
      Electron.systemPreferences.unsubscribeWorkspaceNotification(appChanged);
      timer.interruptUnsafe();
    };
    const close = () => {
      if (session === current) session = null;
      Electron.powerMonitor.off("lock-screen", lost);
      Electron.powerMonitor.off("suspend", lost);
      if (webContents.isDestroyed()) return;
      webContents.off("did-start-loading", lost);
      webContents.off("render-process-gone", lost);
      webContents.off("destroyed", lost);
      holdBackgroundThrottlingOff(webContents, "draw-talk", false);
    };
    screen ??= openMacScreen(() => import("koffi"));
    const surface = openDrawTalkSurface({
      mode,
      preload: environment.path.join(environment.dirname, "o8-draw-talk-preload.cjs"),
      screen,
      onInput: (input) => current.receive(input),
      onLost: () => current.fail("The drawing surface stopped."),
    });
    const parts = {
      surface,
      screen,
      emit,
      onError: (error: unknown) => void run(Effect.logWarning("Draw and talk stopped", error)),
      onEnd: release,
    };
    const record = () => {
      const recording = beginRecording({
        ...parts,
        pointer: () => Electron.screen.getCursorScreenPoint(),
      });
      looking = run(
        Clock.currentTimeMillis.pipe(
          Effect.map(recording.look),
          Effect.repeat(Schedule.spaced(LOOK_EVERY)),
          // Without these looks nothing would notice a password app.
          Effect.onError((cause) => Effect.sync(() => recording.fail(cause))),
        ),
      );
      return recording;
    };
    const current: Session = mode === "draw" ? beginDrawTalk(parts) : record();
    session = current;
    for (const [key, input] of keys)
      Electron.globalShortcut.register(key, () => current.receive(input));
    holdBackgroundThrottlingOff(webContents, "draw-talk", true);
    webContents.on("did-start-loading", lost);
    webContents.on("render-process-gone", lost);
    webContents.on("destroyed", lost);
    Electron.powerMonitor.on("lock-screen", lost);
    Electron.powerMonitor.on("suspend", lost);
    emit({ type: "started", movieOf: mode === "record" ? `screen:${surface.displayId}:0` : null });
  };

  const toggle = Effect.fn("desktop.o8DrawTalk.toggle")(function* (mode: O8DrawTalkMode) {
    if (session) return session.receive({ type: "finish" });
    const main = yield* windows.main;
    // The main page listens and holds the message box, so without it there is nothing to start.
    if (Option.isNone(main)) return yield* desktopWindow.activate;
    if (Electron.systemPreferences.getMediaAccessStatus("screen") !== "granted") {
      main.value.webContents.send(O8_DRAW_TALK_EVENT_CHANNEL, {
        type: "needs-permission",
      } satisfies O8DrawTalkEvent);
      return yield* snapShot.requestPermissions(false);
    }
    begin(main.value, mode);
  });

  /** False when another app, or the other of the two, already holds the keys. */
  const claim = (mode: O8DrawTalkMode, chord: O8DrawTalkConfig["shortcut"]) => {
    const next = chord === null ? null : toElectronAccelerator(chord);
    const held = shortcuts[mode];
    if (next === held) return true;
    if (held !== null) Electron.globalShortcut.unregister(held);
    const free =
      next === null ||
      (!Object.values(shortcuts).includes(next) &&
        Electron.globalShortcut.register(next, () => run(toggle(mode).pipe(Effect.ignoreCause))));
    shortcuts[mode] = free ? next : null;
    return free;
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_DRAW_TALK_CONFIGURE_CHANNEL,
      payload: O8DrawTalkConfig,
      result: O8DrawTalkShortcuts,
      handler: (config) =>
        Effect.sync(() => ({
          draw: claim("draw", config.shortcut),
          record: claim("record", config.recordShortcut),
        })),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_DRAW_TALK_START_CHANNEL,
      payload: O8DrawTalkMode,
      result: Schema.Void,
      handler: (mode) => toggle(mode).pipe(Effect.ignoreCause),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_DRAW_TALK_HEARING_CHANNEL,
      payload: O8DrawTalkHearing,
      result: Schema.Void,
      handler: (hearing) => Effect.sync(() => session?.hearing(hearing)),
    }),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      session?.leave();
      for (const held of Object.values(shortcuts))
        if (held !== null) Electron.globalShortcut.unregister(held);
    }),
  );
});
