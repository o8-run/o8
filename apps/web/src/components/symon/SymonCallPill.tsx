import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MicIcon, MicOffIcon, PhoneOffIcon, SquareIcon, XIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import {
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  stylesLoaded,
} from "../../threadPopoutStore";
import { SymonMark } from "../o8/O8Wordmark";
import { useSymonCallStatus } from "./SymonCallBar";
import {
  answerSymon,
  clearSymonCall,
  endSymonCall,
  interruptSymon,
  muteSymonCall,
  readSymonCallLevels,
  useSymonCall,
} from "./symonCall";
import { useSymonOnScreen } from "./symonOnScreen";

const REST = { width: 256, height: 42 };
const OPEN_WIDTH = 400;
/** Passing by his page on the way elsewhere does not flash the pill. */
const SHOW_MS = 400;
const RESIZE_MS = 300;
/** A pause between two sentences does not close it. */
const SAID_MS = 1200;
const LEVEL_MS = 100;
const WAVE = [0.35, 0.6, 1, 0.55, 0.85, 0.45, 0.3];
/**
 * The window's own look: the same dark pill over every app, whatever theme oper8 is on, and nothing
 * around it, where the page's background would fill its corners.
 */
const PILL_CSS = `
html,body{background:transparent!important;overflow:hidden;user-select:none;cursor:default}
[data-symon-pill]{--pill:#0b0d16;background:var(--pill);border-radius:21px;transition:width .3s cubic-bezier(.32,.72,0,1),height .3s cubic-bezier(.32,.72,0,1);-webkit-app-region:drag}
[data-symon-pill] button{-webkit-app-region:no-drag}
[data-pill=body]{padding:0 20px 16px 42px;font-size:15px;line-height:21px}
[data-pill=words]{max-height:126px}
[data-pill=yes]{color:var(--pill)}
[data-pill=wave]{gap:2.5px}
[data-pill=wave]>span{width:2.5px;background:color-mix(in oklab,var(--primary) 55%,white);transition:scale .1s}
@media (prefers-reduced-motion:reduce){[data-symon-pill],[data-pill=wave]>span{transition:none}}
`;

const watchFocus = (changed: () => void) => {
  window.addEventListener("focus", changed);
  window.addEventListener("blur", changed);
  document.addEventListener("visibilitychange", changed);
  return () => {
    window.removeEventListener("focus", changed);
    window.removeEventListener("blur", changed);
    document.removeEventListener("visibilitychange", changed);
  };
};
const isInFront = () => document.visibilityState === "visible" && document.hasFocus();

/** A call with Symon stays in reach over every app, in a small window, while his page is not in view. */
export function SymonCallPill() {
  const goesOn = useSymonCall(
    ({ state }) => state !== null && (state.phase !== "ended" || state.failure !== null),
  );
  const onPage = useSymonOnScreen();
  const inFront = useSyncExternalStore(watchFocus, isInFront);
  const wanted =
    isElectron &&
    typeof window.desktopBridge?.sizeCallPill === "function" &&
    goesOn &&
    !(inFront && onPage);
  const [shown, setShown] = useState(false);
  if (shown && !wanted) setShown(false);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- waits a moment before a window opens
  useEffect(() => {
    if (!wanted) return;
    const timer = setTimeout(() => setShown(true), SHOW_MS);
    return () => clearTimeout(timer);
  }, [wanted]);
  return shown ? <PillWindow /> : null;
}

let opened = 0;

function PillWindow() {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the pill is a desktop window, open for as long as this is mounted
  useEffect(() => {
    let closed = false;
    let child: Window | null = null;
    let stopMirroring = () => {};
    void (async () => {
      await window.desktopBridge?.sizeCallPill?.(REST);
      if (closed) return;
      opened += 1;
      child = window.open("about:blank", `o8-call-pill:${opened}`, "popup");
      if (!child) return;
      const { document: page } = child;
      makeNodesWithThisDocument(page);
      stopMirroring = mirrorDocumentStyles(page);
      const clear = page.createElement("style");
      clear.textContent = PILL_CSS;
      page.head.append(clear);
      await stylesLoaded(page);
      if (closed) return;
      const container = page.createElement("div");
      page.body.append(container);
      setRoot(container);
    })();
    return () => {
      closed = true;
      stopMirroring();
      child?.close();
    };
  }, []);
  return root ? createPortal(<Pill />, root) : null;
}

/** True while he talks, and for a moment after. */
function useTalking(speaking: boolean) {
  const [talking, setTalking] = useState(speaking);
  if (speaking && !talking) setTalking(true);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a timer that lets his last words stay a moment
  useEffect(() => {
    if (speaking || !talking) return;
    const timer = setTimeout(() => setTalking(false), SAID_MS);
    return () => clearTimeout(timer);
  }, [speaking, talking]);
  return talking;
}

/** Grows the window before the pill does, and shrinks it after. */
function useWindowSize(width: number, height: number) {
  const last = useRef(REST);
  const size = useEffectEvent((next: { width: number; height: number }) => {
    last.current = next;
    void window.desktopBridge?.sizeCallPill?.(next);
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- the size of a desktop window
  useLayoutEffect(() => {
    const most = {
      width: Math.max(width, last.current.width),
      height: Math.max(height, last.current.height),
    };
    if (most.width !== last.current.width || most.height !== last.current.height) size(most);
    if (most.width === width && most.height === height) return;
    const timer = setTimeout(() => size({ width, height }), RESIZE_MS);
    return () => clearTimeout(timer);
  }, [width, height]);
}

function Pill() {
  const gt = useGT();
  const navigate = useNavigate();
  const call = useSymonCall(({ state }) => state);
  const status = useSymonCallStatus();
  const talking = useTalking(call?.speaking === true);
  const [bodyHeight, setBodyHeight] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const ended = call?.phase === "ended";
  const words = call?.turns.findLast(({ reply }) => reply !== "")?.reply ?? "";
  const question = call?.question ?? null;
  const trouble = ended || call?.hiccup ? status : null;
  const open = question !== null || trouble !== null || (talking && words !== "");
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- measures the words before the pill opens around them
  useLayoutEffect(() => {
    if (open && body.current) setBodyHeight(body.current.offsetHeight);
  });
  const width = open ? OPEN_WIDTH : REST.width;
  const height = open ? REST.height + bodyHeight : REST.height;
  useWindowSize(width, height);
  if (!call) return null;

  // The wave says enough while anyone talks or he waits; what he is busy with is said in words.
  const waiting =
    !call.asking &&
    !call.working &&
    !call.muted &&
    (call.localPhase === null || call.localPhase === "listening");
  const waves =
    call.phase === "live" && (call.speaking || call.localPhase === "hearing" || waiting);
  const busy = call.localPhase === "words" ? gt`Working on it` : (status ?? "");
  const title = question !== null ? gt`Needs your yes` : open ? gt`Symon` : waves ? null : busy;

  return (
    <div
      data-symon-pill={question ? "question" : open ? "open" : "rest"}
      style={{ width, height }}
      className="mx-auto overflow-hidden border border-white/12 text-white"
    >
      <div className="flex h-10 items-center gap-1 pr-2 pl-1.5">
        <button
          type="button"
          aria-label={gt`Open Symon`}
          onClick={() => {
            void window.desktopBridge?.revealWindow();
            void navigate({ to: "/symon" });
          }}
          className="flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-full px-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
        >
          <SymonMark aria-hidden className="size-5 shrink-0" />
          {title === null ? <Wave /> : <span className="truncate">{title}</span>}
        </button>
        <span className="min-w-1 flex-1" />
        {call.startedAt && !ended ? <Elapsed since={call.startedAt} /> : null}
        {ended ? (
          <PillIcon label={gt`Dismiss`} onClick={() => clearSymonCall()}>
            <XIcon aria-hidden />
          </PillIcon>
        ) : (
          <>
            {call.localPhase === "speaking" ? (
              <PillIcon label={gt`Interrupt`} onClick={() => interruptSymon()}>
                <SquareIcon aria-hidden />
              </PillIcon>
            ) : null}
            <PillIcon
              label={call.muted ? gt`Unmute` : gt`Mute`}
              onClick={() => muteSymonCall(!call.muted)}
            >
              {call.muted ? <MicOffIcon aria-hidden /> : <MicIcon aria-hidden />}
            </PillIcon>
            <PillIcon label={gt`End the call`} onClick={() => endSymonCall()}>
              <PhoneOffIcon aria-hidden />
            </PillIcon>
          </>
        )}
      </div>
      {open ? (
        <div
          ref={body}
          style={{ width: OPEN_WIDTH - 2 }}
          data-pill="body"
          className="opacity-100 transition-opacity duration-150 ease-out starting:opacity-0"
        >
          {/* GPT live writes as it talks, so its newest words stay in view; Kokoro's come all at once. */}
          <div
            role="status"
            data-pill="words"
            className={cn(
              "flex flex-col overflow-hidden",
              call.localPhase === null ? "justify-end" : "justify-start",
            )}
          >
            <p className="text-pretty">{question?.text ?? trouble ?? words}</p>
          </div>
          {question ? (
            <div className="mt-3 flex items-center gap-2 text-sm">
              <button
                type="button"
                onClick={() => answerSymon(true)}
                data-pill="yes"
                className="h-8 cursor-pointer truncate rounded-md bg-white px-3 font-medium outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
                {question.yes}
              </button>
              <button
                type="button"
                onClick={() => answerSymon(false)}
                className="h-8 shrink-0 cursor-pointer rounded-md border border-white/22 px-3 font-medium outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
              >
                {gt`Not yet`}
              </button>
              <span className="ml-1 truncate text-white/65">{gt`or just say it`}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PillIcon(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      onClick={props.onClick}
      className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/75 outline-none hover:bg-white/12 hover:text-white focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 [&_svg]:size-3.5"
    >
      {props.children}
    </button>
  );
}

/** Moves with whoever is talking, and lies still when nobody is. */
function Wave() {
  const bars = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the call's loudness, which lives outside React
  useEffect(() => {
    let last = -1;
    const timer = setInterval(() => {
      void readSymonCallLevels().then((levels) => {
        const level =
          Math.round(Math.min(1, Math.max(levels?.mic ?? 0, levels?.symon ?? 0) * 1.6) * 20) / 20;
        if (level === last || !bars.current) return;
        last = level;
        bars.current.style.setProperty("--level", String(level));
      });
    }, LEVEL_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <span ref={bars} aria-hidden data-pill="wave" className="flex h-4 items-center">
      {WAVE.map((height, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- the bars never move
          key={index}
          style={{ scale: `1 calc(0.2 + ${height} * 0.8 * var(--level, 0))` }}
          className="h-4 rounded-full"
        />
      ))}
    </span>
  );
}

function Elapsed(props: { readonly since: string }) {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a clock
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(props.since)) / 1000));
  return (
    <span className="mr-1 text-xs text-white/65 tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
