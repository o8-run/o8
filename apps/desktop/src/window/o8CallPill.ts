import * as Electron from "electron";

/**
 * Symon's call, over every app while his page is not in view. Like a thread pop-out, the window is
 * an empty document the main page draws into; it never takes the keyboard from the app in front.
 */
const NAME = "o8-call-pill:";
const FROM_TOP = 8;

export interface CallPillSize {
  readonly width: number;
  readonly height: number;
}

let size: CallPillSize | null = null;
let pill: Electron.BrowserWindow | null = null;
/** Where the person dragged it, as the middle of its top edge. Kept until the app quits. */
let place: { readonly x: number; readonly y: number } | null = null;
let placing = false;

const bounds = ({ width, height }: CallPillSize): Electron.Rectangle => {
  const { workArea } = place
    ? Electron.screen.getDisplayNearestPoint(place)
    : Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint());
  const middle = place?.x ?? workArea.x + workArea.width / 2;
  const top = place?.y ?? workArea.y + FROM_TOP;
  const within = (value: number, from: number, most: number) =>
    Math.round(Math.max(from, Math.min(value, from + most)));
  return {
    x: within(middle - width / 2, workArea.x, workArea.width - width),
    y: within(top, workArea.y, workArea.height - height),
    width,
    height,
  };
};

/** Sizes the pill, and lets the page open it when there is none. */
export function sizeCallPill(next: CallPillSize): void {
  size = {
    width: Math.min(600, Math.max(1, Math.round(next.width))),
    height: Math.min(400, Math.max(1, Math.round(next.height))),
  };
  if (!pill || pill.isDestroyed()) return;
  const now = pill.getBounds();
  // It grows and shrinks around its middle, on the display it is already on.
  place ??= { x: now.x + now.width / 2, y: now.y };
  placing = true;
  pill.setBounds(bounds(size));
  placing = false;
}

/** What the page's `window.open` makes when it asks for the pill; null for any other window. */
export function callPillOptions(
  frameName: string,
  platform: NodeJS.Platform,
): Electron.BrowserWindowConstructorOptions | null {
  if (!frameName.startsWith(NAME) || !size) return null;
  return {
    ...bounds(size),
    ...(platform === "darwin" ? { type: "panel" } : {}),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    acceptFirstMouse: true,
  };
}

export const isCallPill = (window: Electron.BrowserWindow) => window === pill;

/** True when the window the page just made is the pill, which is then set up and shown. */
export function adoptCallPill(
  window: Electron.BrowserWindow,
  frameName: string,
  platform: NodeJS.Platform,
  onClosed: () => void,
): boolean {
  if (!frameName.startsWith(NAME)) return false;
  closeCallPill();
  pill = window;
  window.setAlwaysOnTop(true, "screen-saver");
  if (platform === "darwin")
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      // Without it, macOS takes the app out of the Dock for a moment.
      skipTransformProcessType: true,
    });
  window.webContents.setZoomLevel(0);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.on("move", () => {
    if (placing || window.isDestroyed()) return;
    const { x, y, width } = window.getBounds();
    place = { x: x + width / 2, y };
  });
  window.once("closed", () => {
    if (pill === window) pill = null;
    onClosed();
  });
  window.showInactive();
  return true;
}

/** The pill is empty once the page that draws it is gone. */
export function closeCallPill(): void {
  if (pill && !pill.isDestroyed()) pill.destroy();
  pill = null;
}
