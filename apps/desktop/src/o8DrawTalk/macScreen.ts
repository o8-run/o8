import type { Rect } from "./marks.ts";

/** Constants from the CoreGraphics and CoreFoundation headers. */
const LIST_ON_SCREEN_ONLY = 1;
const IMAGE_BOUNDS_IGNORE_FRAMING = 1;
const NUMBER_SINT64 = 4;
const UTF8 = 0x08000100;
const LEFT_BUTTON = 0;
const LEFT_BUTTON_DOWN = 1;
const SHIFT_KEY = 0x00020000;
/** RGBA in memory: premultiplied, last, 32 bit big endian. */
const BITMAP_RGBA = 1 | (4 << 12);
/** Smooth enough for less than half size, and six times as fast as the best. */
const INTERPOLATION_LOW = 2;
const ASYNC_STACK_BYTES = 4 * 1_024 * 1_024;

export interface ScreenWindow {
  readonly id: number;
  readonly app: string;
  /** 0 for ordinary windows; menus, the Dock and overlays sit on others. */
  readonly layer: number;
  readonly bounds: Rect;
}

/** A picture CoreGraphics holds. `release` it, or its memory stays taken. */
export interface ScreenPicture {
  readonly width: number;
  readonly height: number;
  /** Part of the picture, in its own pixels, as tight RGBA rows of the wanted size. */
  readonly pixels: (
    area: Rect,
    size: { readonly width: number; readonly height: number },
  ) => Promise<Buffer<ArrayBuffer>>;
  readonly release: () => void;
}

/** What the person's hands are doing in any app. Reading it takes no permission. */
export interface Hand {
  /** The pen. Not Option or Fn: holding those talks to Symon. */
  readonly shift: boolean;
  readonly pressed: boolean;
  /** Counts up, so a click shorter than the time between two looks still shows. */
  readonly clicks: number;
}

export interface MacScreen {
  readonly hand: () => Hand;
  readonly windows: () => ReadonlyArray<ScreenWindow>;
  /** Only the windows named, so the caller decides what may be seen. */
  readonly capture: (area: Rect, windowIds: ReadonlyArray<number>) => Promise<ScreenPicture>;
  /** Scrolls what is under the pointer. Does nothing unless the app has Accessibility access. */
  readonly scroll: (right: number, down: number) => void;
  /** Takes Electron's native window handle. A click on that window leaves the app in front there. */
  readonly neverActivate: (handle: Buffer) => void;
}

type Koffi = typeof import("koffi");
type Pointer = bigint | null;

/**
 * Screen pictures without a helper process: `screencapture` takes a third of a second, cannot leave
 * windows out and writes a file. Calls that move pixels run off the main thread, so the pen never waits.
 */
export async function openMacScreen(loadKoffi: () => Promise<Koffi>): Promise<MacScreen> {
  const koffi = await loadKoffi();
  // CoreGraphics overruns koffi's 256 KB worker stack when it scales a picture.
  koffi.config({ ...koffi.config(), async_stack_size: ASYNC_STACK_BYTES });
  const frameworks = "/System/Library/Frameworks";
  const cg = koffi.load(`${frameworks}/CoreGraphics.framework/CoreGraphics`);
  const cf = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const rect = koffi.struct({ x: "double", y: "double", width: "double", height: "double" });

  const release = cf.func("CFRelease", "void", ["void *"]);
  const arrayCount = cf.func("CFArrayGetCount", "long", ["void *"]);
  const arrayItem = cf.func("CFArrayGetValueAtIndex", "void *", ["void *", "long"]);
  const arrayCreate = cf.func("CFArrayCreate", "void *", ["void *", "void *", "long", "void *"]);
  const lookUp = cf.func("CFDictionaryGetValue", "void *", ["void *", "void *"]);
  const numberValue = cf.func("CFNumberGetValue", "bool", ["void *", "int", "void *"]);
  const stringValue = cf.func("CFStringGetCString", "bool", [
    "void *",
    "void *",
    "long",
    "uint32_t",
  ]);
  const windowList = cg.func("CGWindowListCopyWindowInfo", "void *", ["uint32_t", "uint32_t"]);
  const rectValue = cg.func("CGRectMakeWithDictionaryRepresentation", "bool", [
    "void *",
    koffi.out(koffi.pointer(rect)),
  ]);
  const captureWindows = cg.func("CGWindowListCreateImageFromArray", "void *", [
    rect,
    "void *",
    "uint32_t",
  ]);
  const imageWidth = cg.func("CGImageGetWidth", "size_t", ["void *"]);
  const imageHeight = cg.func("CGImageGetHeight", "size_t", ["void *"]);
  const imageCrop = cg.func("CGImageCreateWithImageInRect", "void *", ["void *", rect]);
  const colours = cg.func("CGColorSpaceCreateWithName", "void *", ["void *"]);
  const canvas = cg.func("CGBitmapContextCreate", "void *", [
    "void *",
    "size_t",
    "size_t",
    "size_t",
    "size_t",
    "void *",
    "uint32_t",
  ]);
  const smooth = cg.func("CGContextSetInterpolationQuality", "void", ["void *", "int"]);
  const draw = cg.func("CGContextDrawImage", "void", ["void *", rect, "void *"]);

  const keysHeld = cg.func("CGEventSourceFlagsState", "uint64_t", ["int32_t"]);
  const buttonHeld = cg.func("CGEventSourceButtonState", "bool", ["int32_t", "uint32_t"]);
  const eventCount = cg.func("CGEventSourceCounterForEventType", "uint32_t", [
    "int32_t",
    "uint32_t",
  ]);
  const mayPostEvents = cg.func("CGPreflightPostEventAccess", "bool", []);
  const scrollEvent = cg.func("CGEventCreateScrollWheelEvent2", "void *", [
    "void *",
    "uint32_t",
    "uint32_t",
    "int32_t",
    "int32_t",
    "int32_t",
  ]);
  const postEvent = cg.func("CGEventPost", "void", ["uint32_t", "void *"]);

  // Electron's panels skip the call that tells the window server about this, so without it the first
  // touch of the pen brings this app's windows over the one being drawn on.
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");
  const selector = objc.func("sel_registerName", "void *", ["str"]);
  const sendForPointer = objc.func("void *objc_msgSend(void *, void *)");
  const sendForAnswer = objc.func("bool objc_msgSend(void *, void *, void *)");
  const sendFlag = objc.func("void objc_msgSend(void *, void *, bool)");
  const preventsActivation: Pointer = selector("_setPreventsActivation:");

  const constant = (library: typeof cg, name: string): Pointer =>
    koffi.decode(library.symbol(name, "void *"), "void *");
  const keys = {
    id: constant(cg, "kCGWindowNumber"),
    app: constant(cg, "kCGWindowOwnerName"),
    layer: constant(cg, "kCGWindowLayer"),
    alpha: constant(cg, "kCGWindowAlpha"),
    bounds: constant(cg, "kCGWindowBounds"),
  };
  const srgb = constant(cg, "kCGColorSpaceSRGB");

  const readNumber = (entry: Pointer, key: Pointer) => {
    const value: Pointer = lookUp(entry, key);
    const out = Buffer.alloc(8);
    return value && numberValue(value, NUMBER_SINT64, out) ? Number(out.readBigInt64LE()) : 0;
  };
  const readText = (entry: Pointer, key: Pointer) => {
    const value: Pointer = lookUp(entry, key);
    const out = Buffer.alloc(1_024);
    return value && stringValue(value, out, out.length, UTF8)
      ? out.toString("utf8", 0, out.indexOf(0))
      : "";
  };

  const offMainThread = (
    call: { readonly async: (...args: Array<unknown>) => void },
    ...args: Array<unknown>
  ) =>
    new Promise<Pointer>((resolve, reject) =>
      call.async(...args, (error: Error | null, value: Pointer) =>
        error ? reject(error) : resolve(value),
      ),
    );

  const hold = (image: Pointer): ScreenPicture => {
    let held = true;
    return {
      width: Number(imageWidth(image)),
      height: Number(imageHeight(image)),
      pixels: async (area, { width, height }) => {
        const part: Pointer = imageCrop(image, area);
        if (!part) throw new Error("The part of the screen to draw on could not be cut out.");
        const pixels = Buffer.alloc(width * height * 4);
        const space: Pointer = colours(srgb);
        const context: Pointer = canvas(pixels, width, height, 8, width * 4, space, BITMAP_RGBA);
        try {
          if (!context) throw new Error("No canvas for the picture of the screen.");
          smooth(context, INTERPOLATION_LOW);
          await offMainThread(draw, context, { x: 0, y: 0, width, height }, part);
          return pixels;
        } finally {
          if (context) release(context);
          if (space) release(space);
          release(part);
        }
      },
      release: () => {
        if (held) release(image);
        held = false;
      },
    };
  };

  return {
    hand: () => ({
      shift: (Number(keysHeld(0)) & SHIFT_KEY) !== 0,
      pressed: buttonHeld(0, LEFT_BUTTON),
      clicks: eventCount(0, LEFT_BUTTON_DOWN),
    }),
    windows: () => {
      const list: Pointer = windowList(LIST_ON_SCREEN_ONLY, 0);
      if (!list) return [];
      const windows: Array<ScreenWindow> = [];
      for (let index = 0; index < Number(arrayCount(list)); index += 1) {
        const entry: Pointer = arrayItem(list, index);
        const bounds: Partial<Rect> = {};
        rectValue(lookUp(entry, keys.bounds), bounds);
        windows.push({
          id: readNumber(entry, keys.id),
          app: readText(entry, keys.app),
          layer: readNumber(entry, keys.layer),
          bounds: { x: 0, y: 0, width: 0, height: 0, ...bounds },
        });
      }
      release(list);
      return windows;
    },
    neverActivate: (handle) => {
      const window: Pointer = sendForPointer(handle.readBigUInt64LE(), selector("window"));
      if (window && sendForAnswer(window, selector("respondsToSelector:"), preventsActivation))
        sendFlag(window, preventsActivation, true);
    },
    scroll: (right, down) => {
      if (!mayPostEvents()) return;
      const event: Pointer = scrollEvent(null, 0, 2, -Math.round(down), -Math.round(right), 0);
      if (!event) return;
      postEvent(0, event);
      release(event);
    },
    capture: async (area, windowIds) => {
      const ids = new BigUint64Array(windowIds.map(BigInt));
      const list: Pointer = arrayCreate(null, ids, ids.length, null);
      try {
        const image = await offMainThread(captureWindows, area, list, IMAGE_BOUNDS_IGNORE_FRAMING);
        if (!image) throw new Error("macOS gave no picture of the screen.");
        return hold(image);
      } finally {
        if (list) release(list);
      }
    },
  };
}
