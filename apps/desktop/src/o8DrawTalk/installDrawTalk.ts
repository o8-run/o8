import {
  O8DrawTalkConfig,
  type O8DrawTalkEvent,
  O8DrawTalkHearing,
} from "@oper8/contracts/o8DrawTalk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
import { openDrawTalkSurface } from "./surface.ts";

/** A surface nobody closes would keep the screen covered and the microphone open. */
const LONGEST = "10 minutes";

/** Held only while drawing: the surface never has the keyboard, so these keys reach it from anywhere. */
const KEYS: ReadonlyArray<readonly [string, SurfaceInput]> = [
  ["Escape", { type: "leave" }],
  ["Return", { type: "finish" }],
  ["Enter", { type: "finish" }],
  ["CommandOrControl+Z", { type: "undo" }],
  ["Backspace", { type: "clear" }],
];

/** Draw on the screen and talk: the pictures and marks go to the main page, which does the listening. */
export const installDrawTalk = Effect.fn("desktop.o8DrawTalk.install")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin") return;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const windows = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
  const run = Effect.runForkWith(yield* Effect.context<never>());

  let session: ReturnType<typeof beginDrawTalk> | null = null;
  let screen: Promise<MacScreen> | null = null;
  let shortcut: string | null = null;

  const begin = (main: Electron.BrowserWindow) => {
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
    const release = () => {
      for (const [key] of KEYS) Electron.globalShortcut.unregister(key);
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
    const current: ReturnType<typeof beginDrawTalk> = beginDrawTalk({
      surface: openDrawTalkSurface({
        preload: environment.path.join(environment.dirname, "o8-draw-talk-preload.cjs"),
        screen,
        onInput: (input) => current.receive(input),
        onLost: () => current.fail("The drawing surface stopped."),
      }),
      screen,
      emit,
      onError: (error) => void run(Effect.logWarning("Draw and talk stopped", error)),
      onEnd: release,
    });
    session = current;
    for (const [key, input] of KEYS)
      Electron.globalShortcut.register(key, () => current.receive(input));
    holdBackgroundThrottlingOff(webContents, "draw-talk", true);
    webContents.on("did-start-loading", lost);
    webContents.on("render-process-gone", lost);
    webContents.on("destroyed", lost);
    Electron.powerMonitor.on("lock-screen", lost);
    Electron.powerMonitor.on("suspend", lost);
    emit({ type: "started" });
  };

  const toggle = Effect.fn("desktop.o8DrawTalk.toggle")(function* () {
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
    begin(main.value);
  });

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_DRAW_TALK_CONFIGURE_CHANNEL,
      payload: O8DrawTalkConfig,
      result: Schema.Boolean,
      handler: (config) =>
        Effect.sync(() => {
          const next = config.shortcut === null ? null : toElectronAccelerator(config.shortcut);
          if (next === shortcut) return true;
          if (shortcut !== null) Electron.globalShortcut.unregister(shortcut);
          const free =
            next === null ||
            Electron.globalShortcut.register(next, () => run(toggle().pipe(Effect.ignoreCause)));
          shortcut = free ? next : null;
          return free;
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_DRAW_TALK_START_CHANNEL,
      payload: Schema.Void,
      result: Schema.Void,
      handler: () => toggle().pipe(Effect.ignoreCause),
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
      if (shortcut !== null) Electron.globalShortcut.unregister(shortcut);
    }),
  );
});
