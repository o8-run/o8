import {
  type O8VoiceKey,
  type O8VoiceKeyEvent,
  O8VoiceKeysConfig,
} from "@oper8/contracts/o8VoiceKeys";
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
  O8_VOICE_KEYS_CONFIGURE_CHANNEL,
  O8_VOICE_KEYS_EVENT_CHANNEL,
  O8_VOICE_KEYS_RECORDING_CHANNEL,
  O8_VOICE_KEYS_SELECTION_CHANNEL,
  O8_VOICE_KEYS_WRITE_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import { holdBackgroundThrottlingOff } from "../window/backgroundThrottling.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { createKeyGestures } from "./keyGestures.ts";
import { type MacKeys, openMacKeys, piecesOf } from "./macKeys.ts";
import { type MacSelection, openMacSelection } from "./macSelection.ts";

const LOOK_EVERY = "40 millis";
/** A page out of sight is slow, so it stays awake from the press until its own window is open. */
const AWAKE_AFTER_KEY = "10 seconds";
const BETWEEN_PIECES = "4 millis";
/** macOS counts the keys this app pretends to press a moment later. */
const COUNTED_AFTER = "80 millis";
/** Nobody holds this key to talk, so an unhurried press is a tap too. */
const COMMAND_TAP_MOST_MS = 500;
const LOOK_FOR_COPY_EVERY = "10 millis";
const LOOKS_FOR_COPY = 100;
const LOOK_FOR_LATE_COPY_EVERY = "50 millis";
const LOOKS_FOR_LATE_COPY = 400;
/** Symon's own Mac app listens for the same keys. While it runs, they are its keys. */
const SYMON_APP = "com.misterlabs.symon";
/** A development copy beside the installed app would answer every press a second time. */
const INSTALLED_APP = "run.o8.oper8";

/** Right Option, right Command and Fn, watched from any app. The main page decides what they mean. */
export const installVoiceKeys = Effect.fn("desktop.o8VoiceKeys.install")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin") return;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const windows = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const run = Effect.runForkWith(yield* Effect.context<never>());

  let keys: Promise<MacKeys> | null = null;
  const openKeys = Effect.promise(() => (keys ??= openMacKeys(() => import("koffi"))));
  let macSelection: Promise<MacSelection> | null = null;
  const openSelection = Effect.promise(
    () => (macSelection ??= openMacSelection(() => import("koffi"))),
  );
  let config: O8VoiceKeysConfig = { symon: false, dictate: false, read: false };
  let watching: Fiber.Fiber<unknown> | null = null;
  let resting: Fiber.Fiber<unknown> | null = null;
  let clearingUp: Fiber.Fiber<unknown> | null = null;
  let recording = false;
  let hasEscape = false;
  /** The last words written in another app end at the cursor while nothing was touched since. */
  let touchesAfterWriting: number | null = null;

  const stayAwake = Effect.fn("desktop.o8VoiceKeys.stayAwake")(function* (awake: boolean) {
    const main = yield* windows.main;
    if (Option.isSome(main) && !main.value.webContents.isDestroyed())
      holdBackgroundThrottlingOff(main.value.webContents, "voice-keys", awake);
  });
  const restLater = () => {
    resting?.interruptUnsafe();
    resting = run(
      Effect.sleep(AWAKE_AFTER_KEY).pipe(
        Effect.andThen(Effect.suspend(() => (recording ? Effect.void : stayAwake(false)))),
      ),
    );
  };

  const tell = Effect.fn("desktop.o8VoiceKeys.tell")(function* (
    key: O8VoiceKey,
    step: O8VoiceKeyEvent["step"],
  ) {
    const main = yield* windows.main;
    if (Option.isNone(main)) {
      // The main page does the listening, so this press only brings it back.
      if (step === "held" || step === "double") yield* desktopWindow.activate;
      return;
    }
    if (step === "down" || step === "double") yield* stayAwake(true);
    restLater();
    main.value.webContents.send(O8_VOICE_KEYS_EVENT_CHANNEL, {
      key,
      step,
      inFront: Electron.BrowserWindow.getFocusedWindow() !== null,
    } satisfies O8VoiceKeyEvent);
  });

  const setRecording = (next: boolean) => {
    if (!next && !recording) return;
    recording = next;
    if (next && !hasEscape) {
      hasEscape = Electron.globalShortcut.register("Escape", () => {
        for (const key of ["symon", "dictate"] as const)
          run(tell(key, "dropped").pipe(Effect.ignoreCause));
      });
    } else if (!next && hasEscape) {
      Electron.globalShortcut.unregister("Escape");
      hasEscape = false;
    }
    if (!next) restLater();
  };

  const watchedPages = new WeakSet<Electron.WebContents>();
  /** A page that closes or crashes while it records cannot say that it stopped. */
  const letGoWithPage = (page: Electron.WebContents) => {
    if (watchedPages.has(page)) return;
    watchedPages.add(page);
    page.on("destroyed", () => setRecording(false));
    page.on("render-process-gone", () => setRecording(false));
  };

  const watch = Effect.fn("desktop.o8VoiceKeys.watch")(function* () {
    const mac = yield* openKeys;
    let standsDown = false;
    const gesturesOf = (key: O8VoiceKey, tapMostMs?: number) =>
      createKeyGestures((step) => {
        if (step === "down")
          standsDown =
            mac.isRunning(SYMON_APP) || (environment.isDevelopment && mac.isRunning(INSTALLED_APP));
        if (config[key] && !standsDown) run(tell(key, step).pipe(Effect.ignoreCause));
      }, tapMostMs);
    const symon = gesturesOf("symon");
    const dictate = gesturesOf("dictate");
    const read = gesturesOf("read", COMMAND_TAP_MOST_MS);
    yield* Clock.currentTimeMillis.pipe(
      Effect.map((at) => {
        const { rightOption, rightCommand, fn } = mac.look();
        symon({ ...rightOption, at });
        read({ ...rightCommand, at });
        dictate({ ...fn, at });
      }),
      Effect.repeat(Schedule.spaced(LOOK_EVERY)),
    );
  });

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_VOICE_KEYS_CONFIGURE_CHANNEL,
      payload: O8VoiceKeysConfig,
      result: Schema.Void,
      handler: (next) =>
        Effect.sync(() => {
          config = next;
          // A page that was just loaded records nothing, whatever the one before it did.
          setRecording(false);
          const wanted = next.symon || next.dictate || next.read;
          if (wanted)
            watching ??= run(
              watch().pipe(
                Effect.tapCause((cause) => Effect.logWarning("The voice keys stopped", cause)),
                Effect.ignoreCause,
              ),
            );
          else {
            watching?.interruptUnsafe();
            watching = null;
          }
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_VOICE_KEYS_RECORDING_CHANNEL,
      payload: Schema.Boolean,
      result: Schema.Void,
      handler: Effect.fn("desktop.o8VoiceKeys.recording")(function* (next) {
        const main = yield* windows.main;
        if (Option.isSome(main)) letGoWithPage(main.value.webContents);
        setRecording(next);
      }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_VOICE_KEYS_WRITE_CHANNEL,
      payload: Schema.String,
      result: Schema.Boolean,
      handler: Effect.fn("desktop.o8VoiceKeys.write")(function* (text) {
        const own = Electron.webContents.getFocusedWebContents();
        if (own) {
          yield* Effect.promise(() => own.insertText(text));
          return true;
        }
        const mac = yield* openKeys;
        if (!mac.mayWrite()) {
          Electron.clipboard.writeText(text);
          Electron.systemPreferences.isTrustedAccessibilityClient(true);
          return false;
        }
        const goesOn = mac.touches() === touchesAfterWriting;
        yield* Effect.forEach(
          piecesOf(goesOn ? ` ${text}` : text),
          (piece) =>
            Effect.sync(() => mac.writePiece(piece)).pipe(
              Effect.andThen(Effect.sleep(BETWEEN_PIECES)),
            ),
          { discard: true },
        );
        yield* Effect.sleep(COUNTED_AFTER);
        touchesAfterWriting = mac.touches();
        return true;
      }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: O8_VOICE_KEYS_SELECTION_CHANNEL,
      payload: Schema.Void,
      result: Schema.NullOr(Schema.String),
      handler: Effect.fn("desktop.o8VoiceKeys.selection")(function* () {
        const own = Electron.webContents.getFocusedWebContents();
        if (own)
          return yield* Effect.promise(async () => {
            const frame = own.focusedFrame ?? own.mainFrame;
            return String(await frame.executeJavaScript("`${getSelection()}`").catch(() => ""));
          });
        const mac = yield* openKeys;
        if (!mac.mayWrite()) {
          Electron.systemPreferences.isTrustedAccessibilityClient(true);
          return null;
        }
        const selection = yield* openSelection;
        const said = selection.ask();
        if (said.trim()) return said;
        clearingUp?.interruptUnsafe();
        const copy = selection.copy();
        const text = yield* Effect.sync(copy.arrived).pipe(
          Effect.repeat({
            until: (arrived) => arrived !== null,
            times: LOOKS_FOR_COPY,
            schedule: Schedule.spaced(LOOK_FOR_COPY_EVERY),
          }),
        );
        if (text !== null) {
          copy.restore();
          return text;
        }
        // A busy app may still copy, over what the person had on the clipboard.
        const touches = mac.touches();
        clearingUp = run(
          Effect.sync(() => mac.touches() !== touches || copy.arrived() !== null).pipe(
            Effect.repeat({
              until: (isOver) => isOver,
              times: LOOKS_FOR_LATE_COPY,
              schedule: Schedule.spaced(LOOK_FOR_LATE_COPY_EVERY),
            }),
            Effect.ensuring(Effect.sync(copy.restore)),
          ),
        );
        return "";
      }),
    }),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      watching?.interruptUnsafe();
      resting?.interruptUnsafe();
      clearingUp?.interruptUnsafe();
      if (hasEscape) Electron.globalShortcut.unregister("Escape");
    }),
  );
});
