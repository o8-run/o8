import * as Electron from "electron";
import type { O8DrawTalkMode } from "@oper8/contracts/o8DrawTalk";
import { msg } from "gt-i18n";

import { escapeHtml, renderHtml } from "../DesktopHtml.ts";
import { m } from "../i18n/messages.ts";
import { O8_DRAW_TALK_SURFACE_CHANNEL } from "../ipc/channels.ts";
import type { BarePicture, DrawTalkSurface, SurfaceInput } from "./drawTalkSession.ts";
import type { MacScreen } from "./macScreen.ts";
import template from "./surface.html?raw";

const FROM_BOTTOM = 20;

type PageMessage =
  | SurfaceInput
  | { readonly type: "ready" }
  | { readonly type: "composed"; readonly picture: Uint8Array<ArrayBuffer> };

/**
 * Covers the screen the pointer is on. Like the call pill it never takes the keyboard from the app
 * in front, so an open menu or a hover state is still there to draw on.
 */
export function openDrawTalkSurface({
  mode,
  preload,
  screen,
  onInput,
  onLost,
}: {
  readonly mode: O8DrawTalkMode;
  readonly preload: string;
  readonly screen: Promise<MacScreen>;
  readonly onInput: (input: SurfaceInput) => void;
  /** The page died or hung: the screen must not stay covered. */
  readonly onLost: () => void;
}): DrawTalkSurface & { readonly displayId: number } {
  const display = Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint());
  const { bounds, workArea } = display;
  const window = new Electron.BrowserWindow({
    ...bounds,
    type: "panel",
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload,
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const { webContents } = window;
  window.setAlwaysOnTop(true, "screen-saver");
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  window.setBounds(bounds);
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event) => event.preventDefault());
  webContents.on("render-process-gone", onLost);
  window.on("unresponsive", onLost);

  const show = () =>
    void screen
      .then((mac) => {
        if (window.isDestroyed()) return;
        mac.neverActivate(window.getNativeWindowHandle());
        window.showInactive();
      })
      .catch(onLost);

  let composed: ((picture: Uint8Array<ArrayBuffer>) => void) | null = null;
  webContents.ipc.on(O8_DRAW_TALK_SURFACE_CHANNEL, (_event, message: PageMessage) => {
    if (message.type === "ready") show();
    else if (message.type === "composed") composed?.(message.picture);
    else onInput(message);
  });
  const send = (message: unknown) => {
    if (!window.isDestroyed()) webContents.send(O8_DRAW_TALK_SURFACE_CHANNEL, message);
  };

  const words = (text: string) => escapeHtml(m(text));
  const html = renderHtml(template, {
    barBottom: String(bounds.y + bounds.height - workArea.y - workArea.height + FROM_BOTTOM),
    mode,
    capturing: words(
      mode === "record" ? msg("Recording this screen") : msg("Capturing this screen"),
    ),
    paused: words(msg("Paused while a password app is open")),
    hold: words(msg("Hold ⇧ and drag to draw")).replace("⇧", "<kbd>⇧</kbd>"),
    starting: words(msg("One moment…")),
    listening: words(msg("Listening")),
    notListening: words(msg("Not listening")),
    undo: words(msg("Undo")),
    clear: words(msg("Clear")),
    leave: words(msg("Leave")),
    done: words(msg("Done")),
  });
  window
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, {
      // Chromium sends raw pen movement, ahead of the next frame, only to secure origins.
      baseURLForDataURL: "https://draw-and-talk.invalid/",
    })
    .catch(onLost);

  return {
    windowId: Number(window.getMediaSourceId().split(":")[1]),
    displayId: display.id,
    bounds,
    tell: send,
    letThrough: (through) => {
      if (window.isDestroyed()) return;
      if (through) window.setIgnoreMouseEvents(true, { forward: true });
      else window.setIgnoreMouseEvents(false);
    },
    compose: (picture: BarePicture) =>
      new Promise((resolve) => {
        composed = resolve;
        send({ type: "compose", picture });
      }),
    hide: () => {
      if (!window.isDestroyed()) window.hide();
    },
    close: () => {
      if (!window.isDestroyed()) window.destroy();
    },
  };
}
