import { READ_ALOUD_SKIP_SECONDS, type ReadAloudState } from "@oper8/client-runtime/read-aloud";
import { READ_ALOUD_LETTERS_PER_SECOND, spokenWordAt } from "@oper8/shared/read-aloud";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PauseIcon, PlayIcon, RotateCcwIcon, SquareIcon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { getClientSettings } from "../../hooks/useSettings";
import { readAloudController } from "../../speech/readAloud";
import { SymonMark } from "../o8/O8Wordmark";
import { useSymonCall } from "../symon/symonCall";
import {
  PillIcon,
  PillWindow,
  REST,
  useTitleWidth,
  useWindowSize,
  Wave,
} from "../symon/SymonCallPill";
import { useDictation } from "./dictateKey";
import { SELECTION_READING_ID, useSelectionReading } from "./readKey";

const WIDTH = 440;
const LINE = 22;
const FADE = 20;
const GUESS_EVERY_MS = 200;

/** Over every app while right Command reads what they selected. */
export function ReadingPill() {
  const notice = useSelectionReading((state) => state.notice);
  const { id, status } = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  // There is one small window, and who listens to them needs it more.
  const isDictating = useDictation(({ phase }) => phase.kind !== "off");
  const isWithSymon = useSymonCall(({ state }) => state !== null && state.phase !== "ended");
  const isReading = id === SELECTION_READING_ID && status !== "idle" && status !== "error";
  if (isDictating || isWithSymon || (!isReading && notice === null)) return null;
  return <PillWindow>{isReading ? <Reading status={status} /> : <Notice />}</PillWindow>;
}

function Notice() {
  const gt = useGT();
  const notice = useSelectionReading((state) => state.notice);
  const [label, gap, width] = useTitleWidth();
  useWindowSize(width, REST.height);
  const notices = {
    "nothing-selected": gt`Select some text, then press right ⌘`,
    "not-allowed": gt`Allow this app under Accessibility, then press right ⌘ again`,
    "no-voice": gt`Choose a voice in Settings → Voice → Read aloud first`,
    failed: gt`Couldn't read that aloud`,
  };
  return (
    <div
      data-symon-pill="notice"
      style={{ width, height: REST.height }}
      className="mx-auto overflow-hidden border border-white/12 text-white"
    >
      <div className="flex h-10 items-center gap-2.5 pr-2 pl-3 text-sm font-medium">
        <SymonMark aria-hidden className="size-5 shrink-0" />
        <span ref={label} role="status" className="min-w-0 truncate">
          {notice ? notices[notice] : null}
        </span>
        <span ref={gap} className="flex-1" />
      </div>
    </div>
  );
}

function Reading({ status }: { readonly status: ReadAloudState["status"] }) {
  const gt = useGT();
  const navigate = useNavigate();
  const loudness = useRef(0);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the playing audio's loudness, which only the player reports
  useEffect(
    () =>
      readAloudController.subscribeLevel((level) => {
        loudness.current = level;
      }),
    [],
  );
  const [textHeight, setTextHeight] = useState(0);
  const height = REST.height + (textHeight ? textHeight + 16 : 0);
  useWindowSize(WIDTH, height);
  const isPaused = status === "paused";
  const toggle = isPaused ? gt`Resume reading` : gt`Pause reading`;
  return (
    <div
      data-symon-pill="reading"
      style={{ width: WIDTH, height }}
      className="mx-auto overflow-hidden border border-white/12 text-white"
    >
      <div className="flex h-10 items-center gap-1 pr-2 pl-1.5">
        <button
          type="button"
          aria-label={gt`Voice and speed`}
          onClick={() => {
            void window.desktopBridge?.revealWindow();
            void navigate({ to: "/settings/voice" });
          }}
          className="flex h-8 cursor-pointer items-center gap-2.5 rounded-full px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
        >
          <SymonMark aria-hidden className="size-5 shrink-0" />
          <Wave read={() => Promise.resolve({ mic: 0, symon: loudness.current })} />
        </button>
        <span className="flex-1" />
        <PillIcon
          label={gt`Back 10 seconds`}
          onClick={() => void readAloudController.skip(-READ_ALOUD_SKIP_SECONDS)}
        >
          <RotateCcwIcon aria-hidden />
        </PillIcon>
        <PillIcon
          label={toggle}
          onClick={() =>
            isPaused ? void readAloudController.resume() : readAloudController.pause()
          }
        >
          {isPaused ? <PlayIcon aria-hidden /> : <PauseIcon aria-hidden />}
        </PillIcon>
        <PillIcon label={gt`Stop reading`} onClick={() => readAloudController.stop()}>
          <SquareIcon aria-hidden />
        </PillIcon>
      </div>
      <Words isPlaying={status === "playing"} onHeight={setTextHeight} />
    </div>
  );
}

/**
 * The word being said. It stays the last one known in the gap between two pieces of audio, and is
 * guessed from the usual pace until the first word's time is known, a few seconds in.
 */
function useSpokenWord(text: string, isPlaying: boolean) {
  const now = useSyncExternalStore(
    readAloudController.subscribeHighlight,
    readAloudController.getHighlight,
  );
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  const word = (now ?? last)?.word ?? null;
  const [guess, setGuess] = useState(0);
  const isGuessing = isPlaying && word === null;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows a voice that does not say yet where it is
  useEffect(() => {
    if (!isGuessing) return;
    const letters =
      (READ_ALOUD_LETTERS_PER_SECOND * getClientSettings().readAloud.speed * GUESS_EVERY_MS) / 1000;
    const timer = setInterval(() => setGuess((at) => at + letters), GUESS_EVERY_MS);
    return () => clearInterval(timer);
  }, [isGuessing]);
  if (word) return word;
  return guess > 0 && guess < text.length ? spokenWordAt(text, Math.floor(guess)) : null;
}

/** The text runs past as it is read, like on a teleprompter, with the word being said lit. */
function Words(props: {
  readonly isPlaying: boolean;
  readonly onHeight: (height: number) => void;
}) {
  const { onHeight } = props;
  const text = useSelectionReading((state) => state.text);
  const word = useSpokenWord(text, props.isPlaying);
  const view = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const paragraphs = [...text.matchAll(/[^\n]+/g)].map((match) => ({
    start: match.index,
    text: match[0],
  }));
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- opens the pill around the text and moves the text to the lit word, whose place only the layout knows
  useLayoutEffect(() => {
    if (!view.current || !page.current) return;
    onHeight(view.current.offsetHeight);
    const lit = page.current.querySelector<HTMLElement>("[data-pill=lit]");
    const most = Math.max(0, page.current.offsetHeight - view.current.offsetHeight);
    const top = lit ? Math.min(most, Math.max(0, lit.offsetTop - LINE)) : 0;
    page.current.style.translate = `0 ${-top}px`;
    view.current.style.setProperty("--above", `${Math.min(FADE, top)}px`);
    view.current.style.setProperty("--below", `${Math.min(FADE, most - top)}px`);
  });
  return (
    <div ref={view} data-pill="reading">
      <div ref={page} className="relative">
        {paragraphs.map((paragraph) => {
          const end = paragraph.start + paragraph.text.length;
          const isHere = word !== null && word.start < end && word.end > paragraph.start;
          return (
            <Paragraph
              key={paragraph.start}
              text={paragraph.text}
              isSaid={word !== null && word.start >= end}
              from={isHere ? Math.max(0, word.start - paragraph.start) : null}
              to={isHere ? word.end - paragraph.start : null}
            />
          );
        })}
      </div>
    </div>
  );
}

/** Only the paragraph being read changes, so a long text costs no more than a short one. */
const Paragraph = memo(function Paragraph(props: {
  readonly text: string;
  readonly isSaid: boolean;
  readonly from: number | null;
  readonly to: number | null;
}) {
  const { text, from, to } = props;
  if (from === null || to === null) return <p data-said={props.isSaid || undefined}>{text}</p>;
  return (
    <p>
      <span data-said>{text.slice(0, from)}</span>
      <span data-pill="lit">{text.slice(from, to)}</span>
      {text.slice(to)}
    </p>
  );
});
