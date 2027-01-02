import { create } from "zustand";

import { getClientSettings } from "../../hooks/useSettings";
import { readAloudController } from "../../speech/readAloud";
import { paragraphsOf } from "./selectedText";

/** What the read-aloud controller calls the text read with right Command. */
export const SELECTION_READING_ID = "o8-selection";
const NOTICE_MS = 3_000;

export type ReadNotice = "nothing-selected" | "not-allowed" | "no-voice" | "failed";

/** What the pill shows while right Command reads for the person. */
export const useSelectionReading = create<{
  readonly text: string;
  readonly notice: ReadNotice | null;
}>(() => ({ text: "", notice: null }));

/** Any text being read aloud, also an answer they started with its button. */
const isReading = () => {
  const { status } = readAloudController.getSnapshot();
  return status !== "idle" && status !== "error";
};

/** Right Command: one press reads what is selected, the next one stops. */
export function createReadKey(options: {
  /** The text selected in any app. Null when macOS does not let this app see it. */
  readonly selection: () => Promise<string | null>;
  /** Reads the newest answer of the chat in front of them. False when there is none. */
  readonly readAnswer: () => boolean;
}) {
  let hide: ReturnType<typeof setTimeout> | undefined;
  /** The press whose text is being fetched or turned into speech. */
  let starting: object | null = null;

  const tell = (notice: ReadNotice | null) => {
    clearTimeout(hide);
    useSelectionReading.setState({ notice });
    if (notice) hide = setTimeout(() => tell(null), NOTICE_MS);
  };
  const stop = () => {
    starting = null;
    tell(null);
    readAloudController.stop();
  };
  const read = async (inFront: boolean) => {
    const mine = {};
    starting = mine;
    tell(null);
    const selected = await options.selection().catch(() => "");
    if (starting !== mine) return;
    const text = paragraphsOf(selected ?? "");
    const settings = getClientSettings().readAloud;
    if (!text) {
      starting = null;
      if (selected === null) tell("not-allowed");
      else if (!inFront || !options.readAnswer()) tell("nothing-selected");
      return;
    }
    if (settings.provider === "off") {
      starting = null;
      return tell("no-voice");
    }
    useSelectionReading.setState({ text });
    // They picked this text themselves, so none of it is left out.
    await readAloudController.start(SELECTION_READING_ID, text, {
      ...settings,
      skipCodeBlocks: false,
    });
    if (starting === mine) starting = null;
    const { id, status } = readAloudController.getSnapshot();
    if (id === SELECTION_READING_ID && status === "error") tell("failed");
  };

  return {
    press: (inFront: boolean) => {
      if (starting || isReading()) stop();
      else void read(inFront);
    },
    close: () => {
      if (readAloudController.getSnapshot().id === SELECTION_READING_ID) stop();
      starting = null;
      tell(null);
    },
  };
}
