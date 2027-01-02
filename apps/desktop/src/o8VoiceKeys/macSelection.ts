type Pointer = bigint | null;

/** Constants from the CoreGraphics headers. */
const COMMAND_FLAG = 0x100000;
const C_KEY = 8;
/** An app that hangs must not hang this one. */
const ANSWER_WITHIN_S = 0.3;

export interface MacSelection {
  /** What the app in front says is selected. Many apps, browsers among them, say nothing. */
  readonly ask: () => string;
  /** Presses Command-C in the app in front, and keeps what was on the clipboard. */
  readonly copy: () => {
    /** The copied text, or null while nothing has arrived. */
    readonly arrived: () => string | null;
    /** Puts the clipboard back as it was. */
    readonly restore: () => void;
  };
}

/** Reads the text selected in another app. Needs the Accessibility permission. */
export async function openMacSelection(
  loadKoffi: () => Promise<typeof import("koffi")>,
): Promise<MacSelection> {
  const koffi = await loadKoffi();
  const frameworks = "/System/Library/Frameworks";
  const cg = koffi.load(`${frameworks}/CoreGraphics.framework/CoreGraphics`);
  const cf = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const services = koffi.load(`${frameworks}/ApplicationServices.framework/ApplicationServices`);
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");

  const keyEvent = cg.func("CGEventCreateKeyboardEvent", "void *", ["void *", "uint16_t", "bool"]);
  const setFlags = cg.func("CGEventSetFlags", "void", ["void *", "uint64_t"]);
  const post = cg.func("CGEventPost", "void", ["uint32_t", "void *"]);
  const cfRelease = cf.func("CFRelease", "void", ["void *"]);
  const typeOf = cf.func("CFGetTypeID", "unsigned long", ["void *"]);
  const stringType = cf.func("CFStringGetTypeID", "unsigned long", []);
  const appElement = services.func("AXUIElementCreateApplication", "void *", ["int"]);
  const setTimeLimit = services.func("AXUIElementSetMessagingTimeout", "int32_t", [
    "void *",
    "float",
  ]);
  const copyAttribute = services.func(
    "int32_t AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)",
  );

  const classNamed = objc.func("objc_getClass", "void *", ["str"]);
  const selector = objc.func("sel_registerName", "void *", ["str"]);
  const send = objc.func("void *objc_msgSend(void *, void *)");
  const sendObject = objc.func("void *objc_msgSend(void *, void *, void *)");
  const sendObjects = objc.func("void *objc_msgSend(void *, void *, void *, void *)");
  const sendIndex = objc.func("void *objc_msgSend(void *, void *, unsigned long)");
  const sendText = objc.func("void *objc_msgSend(void *, void *, str)");
  const count = objc.func("long objc_msgSend(void *, void *)");
  const number = objc.func("int objc_msgSend(void *, void *)");
  const utf8 = objc.func("str objc_msgSend(void *, void *)");

  const get = (target: Pointer, name: string): Pointer => send(target, selector(name));
  const make = (className: string) => get(get(classNamed(className), "alloc"), "init");
  const nsString = (text: string): Pointer =>
    sendText(classNamed("NSString"), selector("stringWithUTF8String:"), text);
  const each = (list: Pointer, visit: (item: Pointer) => void) => {
    const length = list ? Number(count(list, selector("count"))) : 0;
    for (let index = 0; index < length; index++)
      visit(sendIndex(list, selector("objectAtIndex:"), index));
  };

  const board = () => get(classNamed("NSPasteboard"), "generalPasteboard");
  const changes = () => Number(count(board(), selector("changeCount")));
  /** The clipboard's own items are gone with the next copy, so these are new ones. */
  const itemsKept = () => {
    const kept = make("NSMutableArray");
    each(get(board(), "pasteboardItems"), (item) => {
      const copy = make("NSPasteboardItem");
      each(get(item, "types"), (type) => {
        const data: Pointer = sendObject(item, selector("dataForType:"), type);
        if (data) sendObjects(copy, selector("setData:forType:"), data, type);
      });
      sendObject(kept, selector("addObject:"), copy);
      get(copy, "release");
    });
    return kept;
  };

  const attributeOf = (element: Pointer, name: string): Pointer => {
    const out: [Pointer] = [null];
    return copyAttribute(element, nsString(name), out) === 0 ? out[0] : null;
  };

  return {
    ask: () => {
      const front = get(get(classNamed("NSWorkspace"), "sharedWorkspace"), "frontmostApplication");
      const app: Pointer = front && appElement(number(front, selector("processIdentifier")));
      if (!app) return "";
      setTimeLimit(app, ANSWER_WITHIN_S);
      const focused = attributeOf(app, "AXFocusedUIElement");
      cfRelease(app);
      if (!focused) return "";
      const selected = attributeOf(focused, "AXSelectedText");
      cfRelease(focused);
      if (!selected) return "";
      const isText = Number(typeOf(selected)) === Number(stringType());
      const text: string = isText ? (utf8(selected, selector("UTF8String")) ?? "") : "";
      cfRelease(selected);
      return text;
    },
    copy: () => {
      const kept = itemsKept();
      const before = changes();
      for (const down of [true, false]) {
        const event: Pointer = keyEvent(null, C_KEY, down);
        if (!event) break;
        setFlags(event, COMMAND_FLAG);
        post(0, event);
        cfRelease(event);
      }
      let copied: number | null = null;
      return {
        arrived: () => {
          const now = changes();
          if (now === before) return null;
          copied = now;
          const text: Pointer = sendObject(
            board(),
            selector("stringForType:"),
            nsString("public.utf8-plain-text"),
          );
          return text ? (utf8(text, selector("UTF8String")) ?? "") : "";
        },
        restore: () => {
          // Something newer than this copy is what the person wants to keep.
          if (copied !== null && changes() === copied) {
            get(board(), "clearContents");
            sendObject(board(), selector("writeObjects:"), kept);
          }
          get(kept, "release");
        },
      };
    },
  };
}
