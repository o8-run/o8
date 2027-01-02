import type { KeyLook } from "./keyGestures.ts";

/** Constants from the CoreGraphics and IOKit headers. */
const HARDWARE = 1;
const KEY_DOWN = 10;
const MOUSE_DOWN = 1;
const RIGHT_MOUSE_DOWN = 3;
const FN_KEY = 63;
const RIGHT_OPTION = 0x40;
const RIGHT_COMMAND = 0x10;
const RIGHT_CONTROL = 0x2000;
/** Left Control, both Shifts, left Command and left Option. */
const OTHER_MODIFIERS = 0x01 | 0x02 | 0x04 | 0x08 | 0x20 | RIGHT_CONTROL;
/** The most text macOS takes from one pretend key press. */
const UNITS_PER_KEY = 20;

type Look = Omit<KeyLook, "at">;
type Pointer = bigint | null;

export interface MacKeys {
  /** Reads the keyboard itself, in any app. Takes no permission. */
  readonly look: () => {
    readonly rightOption: Look;
    readonly rightCommand: Look;
    readonly fn: Look;
  };
  readonly isRunning: (bundleId: string) => boolean;
  readonly mayWrite: () => boolean;
  /** Changes with every key and click, so the cursor may stand somewhere else. */
  readonly touches: () => number;
  /** Writes one of the `piecesOf` a text where the keyboard is. */
  readonly writePiece: (piece: string) => void;
}

/** Splits between characters, so none is cut in half. */
export function piecesOf(text: string): ReadonlyArray<string> {
  const pieces: Array<string> = [];
  let piece = "";
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (piece && piece.length + segment.length > UNITS_PER_KEY) {
      pieces.push(piece);
      piece = "";
    }
    piece += segment;
  }
  return piece ? [...pieces, piece] : pieces;
}

export async function openMacKeys(
  loadKoffi: () => Promise<typeof import("koffi")>,
): Promise<MacKeys> {
  const koffi = await loadKoffi();
  const frameworks = "/System/Library/Frameworks";
  const cg = koffi.load(`${frameworks}/CoreGraphics.framework/CoreGraphics`);
  const cf = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");

  const flags = cg.func("CGEventSourceFlagsState", "uint64_t", ["int32_t"]);
  const isDown = cg.func("CGEventSourceKeyState", "bool", ["int32_t", "uint16_t"]);
  const count = cg.func("CGEventSourceCounterForEventType", "uint32_t", ["int32_t", "uint32_t"]);
  const mayPostEvents = cg.func("CGPreflightPostEventAccess", "bool", []);
  const keyEvent = cg.func("CGEventCreateKeyboardEvent", "void *", ["void *", "uint16_t", "bool"]);
  const setFlags = cg.func("CGEventSetFlags", "void", ["void *", "uint64_t"]);
  const setText = cg.func("CGEventKeyboardSetUnicodeString", "void", [
    "void *",
    "unsigned long",
    "str16",
  ]);
  const post = cg.func("CGEventPost", "void", ["uint32_t", "void *"]);
  const release = cf.func("CFRelease", "void", ["void *"]);

  const classNamed = objc.func("objc_getClass", "void *", ["str"]);
  const selector = objc.func("sel_registerName", "void *", ["str"]);
  const sendText = objc.func("void *objc_msgSend(void *, void *, str)");
  const sendPointer = objc.func("void *objc_msgSend(void *, void *, void *)");
  const sendForCount = objc.func("unsigned long objc_msgSend(void *, void *)");

  return {
    look: () => {
      const held = Number(flags(HARDWARE));
      const others = count(HARDWARE, KEY_DOWN);
      const fn = isDown(HARDWARE, FN_KEY);
      const isHeld = (key: number) => (held & key) !== 0;
      return {
        rightOption: {
          held: isHeld(RIGHT_OPTION),
          others,
          inChord: isHeld(OTHER_MODIFIERS | RIGHT_COMMAND) || fn,
        },
        rightCommand: {
          held: isHeld(RIGHT_COMMAND),
          // Command with a click opens a link in a new tab, among other things.
          others: others + count(HARDWARE, MOUSE_DOWN) + count(HARDWARE, RIGHT_MOUSE_DOWN),
          inChord: isHeld(OTHER_MODIFIERS | RIGHT_OPTION) || fn,
        },
        fn: {
          held: fn,
          others,
          inChord: isHeld(OTHER_MODIFIERS | RIGHT_COMMAND | RIGHT_OPTION),
        },
      };
    },
    isRunning: (bundleId) => {
      const name: Pointer = sendText(
        classNamed("NSString"),
        selector("stringWithUTF8String:"),
        bundleId,
      );
      const apps: Pointer = sendPointer(
        classNamed("NSRunningApplication"),
        selector("runningApplicationsWithBundleIdentifier:"),
        name,
      );
      return apps !== null && Number(sendForCount(apps, selector("count"))) > 0;
    },
    mayWrite: () => mayPostEvents(),
    touches: () => count(HARDWARE, KEY_DOWN) + count(HARDWARE, MOUSE_DOWN),
    writePiece: (piece) => {
      for (const down of [true, false]) {
        const event: Pointer = keyEvent(null, 0, down);
        if (!event) return;
        // Without this the keys the person still holds would turn the text into shortcuts.
        setFlags(event, 0);
        setText(event, piece.length, piece);
        post(0, event);
        release(event);
      }
    },
  };
}
