import {
  placeCalls,
  requestSymonAnswerChat,
  requestSymonAsk,
  requestSymonBriefing,
  requestSymonMessages,
  requestSymonPicture,
  type SymonCallState,
  symonPageHtml,
} from "@oper8/client-runtime/voice-input";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { EnvironmentSymonAttachment, EnvironmentSymonErrand } from "@oper8/contracts/speech";
import * as Option from "effect/Option";
import { part, plural, T, useGT } from "gt-react";
import { ArrowUpIcon, ImageIcon, PhoneIcon, XIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "../../env";
import {
  createComposerImageThumbnail,
  isHeicImageFile,
  prepareImageForAttachment,
  readFileAsDataUrl,
} from "../../lib/imageCompression";
import { cn, randomUUID } from "../../lib/utils";
import { TextFieldSpeechControls, useTextFieldSpeech } from "../../speech/useTextFieldSpeech";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Symon } from "../../state/o8Symon";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ComposerAttachButton } from "../chat/ComposerAttachmentStrip";
import { ComposerImageThumbnail } from "../chat/ComposerImageThumbnail";
import { messageActionPillClassName } from "../chat/ComposerPrimaryActions";
import { ComposerNearRing } from "../chat/ComposerNearRing";
import { ComposerSurface, composerMainSurfaceClassName } from "../chat/ComposerSurface";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { useShowMainApp } from "../sidebar/mainAppLocation";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { SymonBriefing } from "./SymonBriefing";
import { SymonDecisions } from "./SymonDecisions";
import { SymonErrandBack, SymonErrandsOut } from "./SymonErrands";
import { SymonCallBar } from "./SymonCallBar";
import { keepBriefing, markAnswered, stillWaiting, useLastBriefing } from "./lastBriefing";
import {
  isSymonCallRequest,
  startSymonCall,
  SYMON_CALL_AVAILABLE,
  useSymonCall,
} from "./symonCall";
import { countSymonOnScreen } from "./symonOnScreen";

interface SymonMessage {
  readonly id: string;
  readonly from: "me" | "symon";
  readonly text: string;
  readonly at: string;
  /** "update" is a note sent while Symon is still working. */
  readonly kind?: string | undefined;
  /** Small previews of the pictures sent with this message, kept where it was sent from. */
  readonly images?: ReadonlyArray<string>;
  /** How many pictures went with it, for a device that has no previews. */
  readonly pictures?: number | undefined;
  /** On Symon's messages: the type of the picture he sent, fetched by message id. */
  readonly picture?: string | undefined;
  /** On Symon's messages: he sent a page, fetched by message id. */
  readonly page?: boolean | undefined;
  /** The chat it came back from, or on the person's messages the chat it went straight to. */
  readonly errand?: EnvironmentSymonErrand | undefined;
  /** Its place in the conversation the server keeps; absent until the server has it. */
  readonly seq?: number;
}

interface Picture {
  readonly id: string;
  readonly file: File;
}

const MAX_PICTURES = 4;
const PICTURE_BYTES = 1_500_000;
const SENDABLE = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const isPicture = (file: File) => file.type.startsWith("image/") || isHeicImageFile(file);

/** Shrinks one picture to what its computer accepts. */
async function attachment(file: File): Promise<EnvironmentSymonAttachment> {
  const prepared = await prepareImageForAttachment(file, PICTURE_BYTES);
  if (!prepared.ok || !SENDABLE.has(prepared.file.type)) {
    throw new Error("A picture could not be prepared.");
  }
  const base64 = (await readFileAsDataUrl(prepared.file)).split(",")[1];
  if (!base64) throw new Error("A picture could not be prepared.");
  return { mime: prepared.file.type as EnvironmentSymonAttachment["mime"], base64 };
}

const STORE = "o8:symon:messages";
const KEPT = 300;
const WAITING_POLL_MS = 3000;
const IDLE_POLL_MS = 20_000;
/** Once the server pushes his state, a read this often only covers a push that was lost. */
const PUSHED_POLL_MS = 60_000;
/** Words that grow this close to the end of the conversation keep it scrolled there. */
const FOLLOW_PX = 160;

function readStored(): SymonMessage[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(parsed) ? (parsed as SymonMessage[]) : [];
  } catch {
    return [];
  }
}

function store(messages: ReadonlyArray<SymonMessage>) {
  try {
    localStorage.setItem(STORE, JSON.stringify(messages.slice(-KEPT)));
  } catch {
    // The page still works for this visit without the saved copy.
  }
}

/** What is being said on a call, as messages of the conversation. */
function spokenOn(call: SymonCallState | null): ReadonlyArray<SymonMessage> {
  if (!call) return [];
  const saying = call.turns.findLast((turn) => turn.user === null)?.id;
  return call.turns.flatMap(({ id, at, user, reply }): SymonMessage[] => {
    const said = user ?? (id === saying ? call.saying : "");
    return [
      ...(said ? [{ id: `said:${id}`, from: "me" as const, text: said, at }] : []),
      ...(reply ? [{ id: `reply:${id}`, from: "symon" as const, text: reply, at }] : []),
    ];
  });
}

interface SymonStatus {
  readonly reachable: boolean;
  readonly thinking: boolean;
}

export function SymonStatusDot({ reachable, thinking }: SymonStatus) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2.5 shrink-0 rounded-full transition-colors",
        reachable ? "bg-primary" : "bg-muted-foreground/40",
        thinking && reachable && "motion-safe:animate-pulse",
      )}
    />
  );
}

/** Symon's own page. */
export function SymonPage() {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <SymonConversation autoFocus>
          {(status) => (
            <WorkspacePageHeader electron={isElectron} className="border-b">
              <SymonStatusDot {...status} />
              <h1 className="truncate text-sm font-medium">
                <T>Symon</T>
              </h1>
              {status.reachable ? null : (
                <span role="status" className="truncate text-sm text-muted-foreground">
                  <T>Can't be reached right now</T>
                </span>
              )}
            </WorkspacePageHeader>
          )}
        </SymonConversation>
      </div>
    </SidebarInset>
  );
}

/** His briefing in the one conversation he keeps with the person, under a header that says how he is. */
export function SymonConversation(props: {
  readonly children: (status: SymonStatus) => ReactNode;
  readonly autoFocus?: boolean;
  /** Whether something covers all of it. */
  readonly covered?: boolean;
}) {
  const { covered = false } = props;
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const [kept, setStateMessages] = useState<SymonMessage[]>(readStored);
  const call = useSymonCall();
  // Once the server has the finished call, the conversation itself holds what was said.
  const callKept = kept.some((message) => message.id.startsWith(`call:${call.callId}`));
  const spoken = spokenOn(callKept ? null : call.state);
  const messages = placeCalls(kept, spoken);
  const spokenChars = spoken.reduce((chars, { text }) => chars + text.length, 0);
  // The saved copy is written where the list changes, so a reload shows the same thread.
  const setMessages = (change: (current: SymonMessage[]) => SymonMessage[]) =>
    setStateMessages((current) => {
      const next = change(current);
      if (next !== current) store(next);
      return next;
    });
  // `waiting` is the server's list; `sending` covers a message it has not received yet.
  const [waiting, setWaiting] = useState<ReadonlyArray<string>>([]);
  const [sending, setSending] = useState<ReadonlyArray<string>>([]);
  // False once a read of its computer fails; a later read that works sets it back.
  const [reachable, setReachable] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  // A card on the canvas can be out of view, where nothing in it is read.
  const [inView, setInView] = useState(false);
  const onScreen = inView && !covered;
  const thinking = waiting.length > 0 || sending.length > 0;
  const symon = useEnvironmentQuery(
    environmentId === null ? null : o8Symon.live({ environmentId, input: {} }),
  ).data;
  const last = useLastBriefing();
  const { briefing } = last;
  const decisions = stillWaiting(last);
  // Skipped to, instead of his most urgent.
  const [first, setFirst] = useState<string | null>(null);
  const decision = decisions.find(({ title }) => title === first) ?? decisions[0];
  /** What they answered last in this visit. */
  const [decided, setDecided] = useState<string | null>(null);
  // While they work through what waits on them, the page stays there instead of following replies.
  // Holds how much Symon had written when they started.
  const [deciding, setDeciding] = useState<number | null>(null);
  const written = messages.filter(({ from, errand }) => from === "symon" && !errand).length;
  const wrote = deciding !== null && written > deciding;
  const staying = deciding !== null && (decisions.length > 0 || thinking || wrote);
  const decide = (label: string) => {
    setDecided(label);
    setDeciding(deciding ?? written);
    setFirst(null);
  };
  /** The title of the briefing item the next message is about. */
  const [about, setAbout] = useState<string | null>(null);
  /** The chat the next message goes straight to. */
  const [to, setTo] = useState<EnvironmentSymonErrand | null>(null);
  const writeTo = (errand: EnvironmentSymonErrand) => {
    setAbout(null);
    setTo(errand);
  };
  // The briefing sits after everything read before this visit, so news and replies follow it.
  const [opened, setOpened] = useState<{ readSeq: number; latestSeq: number } | null>(null);
  if (opened === null && symon) setOpened({ readSeq: symon.readSeq, latestSeq: symon.latestSeq });
  const readBefore = opened?.readSeq ?? null;
  const newsSeq = symon && opened && symon.latestSeq !== opened.latestSeq ? symon.latestSeq : null;
  const briefed = briefing !== null && readBefore !== null;
  const briefingAt = briefed
    ? messages.findLastIndex((message) => message.seq !== undefined && message.seq <= readBefore) +
      1
    : -1;
  const briefingLast = briefed && briefingAt === messages.length;
  const briefingTop = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- keeps the scroller (a DOM node) at the briefing, or at the newest message below it
  useEffect(() => {
    const box = scroller.current;
    if (!box || staying) return;
    // Only this list scrolls: `scrollIntoView` would shift the canvas under a card as well.
    box.scrollTop = (briefingLast ? briefingTop.current?.offsetTop : undefined) ?? box.scrollHeight;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs again when a message or the briefing arrives, the working dot shows, or the call bar comes or goes
  }, [messages.length, thinking, briefed, briefingLast, staying, call.state?.phase]);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- keeps the scroller (a DOM node) on words that grow while they are said, unless the person scrolled up
  useEffect(() => {
    const box = scroller.current;
    if (!box || spokenChars === 0 || call.state?.phase !== "live") return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_PX)
      box.scrollTop = box.scrollHeight;
  }, [spokenChars, call.state?.phase]);

  const outCount = symon?.out?.length ?? 0;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- keeps the end of the scroller (a DOM node) in view when what is below it grows
  useEffect(() => {
    const box = scroller.current;
    if (!box || briefingLast || staying) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_PX)
      box.scrollTop = box.scrollHeight;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs again when a chat goes out or comes back, or its computer turns to one
  }, [to, outCount, briefingLast, staying]);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- watches whether the conversation is in view
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries.at(-1)?.isIntersecting ?? false),
      { threshold: 0.3 },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- keeps his toasts away while the conversation shows the same words
  useEffect(() => (onScreen ? countSymonOnScreen() : undefined), [onScreen]);

  const readBriefing = useEffectEvent(async () => {
    if (!prepared) return;
    const read = await runEnvironmentSpeech(requestSymonBriefing(prepared)).catch(() => null);
    if (read) keepBriefing(read);
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- reads the briefing from its computer when this page opens, comes back into view or he writes
  useEffect(() => {
    if (!prepared) return;
    const read = () => {
      if (document.visibilityState === "visible") void readBriefing();
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- what he writes after the page opened may change the briefing too
  }, [prepared, newsSeq]);

  const collect = useEffectEvent(async () => {
    if (!prepared) return;
    const after = kept.reduce((most, message) => Math.max(most, message.seq ?? 0), 0);
    const read = await runEnvironmentSpeech(requestSymonMessages(prepared, after));
    setWaiting(read.waiting);
    setReachable(read.reachable);
    const incoming = read.messages.filter((message) => !isSymonCallRequest(message.id));
    if (incoming.length === 0) return;
    setMessages((current) => {
      const arrived = new Map(incoming.map((message) => [message.id, message]));
      // A message sent from here is already shown, with its previews; it only gains its place.
      const placed = current.map((message) => {
        const match = arrived.get(message.id);
        return match ? { ...message, seq: match.seq } : message;
      });
      const known = new Set(current.map((message) => message.id));
      return [...placed, ...incoming.filter((message) => !known.has(message.id))];
    });
  });

  const latestSeq = symon?.latestSeq;
  const pollMs =
    latestSeq !== undefined ? PUSHED_POLL_MS : thinking ? WAITING_POLL_MS : IDLE_POLL_MS;
  const markRead = useAtomCommand(o8Symon.markRead, { label: "Symon read", reportFailure: false });
  const shownSeq = messages.reduce((most, message) => Math.max(most, message.seq ?? 0), 0);
  const unseen = onScreen && symon !== null && shownSeq > symon.readSeq;
  const sawAll = useEffectEvent((seq: number) => {
    if (environmentId !== null && document.visibilityState === "visible")
      void markRead({ environmentId, input: { seq } });
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- tells the server what this page has shown, so his badge clears on every device
  useEffect(() => {
    if (!unseen) return;
    const seen = () => sawAll(shownSeq);
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [unseen, shownSeq]);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- a timer that polls its computer while this page is open
  useEffect(() => {
    if (!prepared) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      // A missed poll is retried on the next one; the answers stay on its computer until held.
      await collect().catch(() => undefined);
      if (!stopped) timer = setTimeout(tick, pollMs);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a pushed change reads at once
  }, [prepared, pollMs, latestSeq]);

  const destination = useVoiceTranscriptionDestination();
  const showCanvas = useShowMainApp();
  const callSymon = () => {
    if (!prepared || environmentId === null) return;
    startSymonCall({
      prepared,
      voice: symon?.voice ?? "live",
      destination,
      showCanvas,
      onRead: (seq) => void markRead({ environmentId, input: { seq } }),
    });
  };

  const send = async (
    text: string,
    pictures: ReadonlyArray<Picture>,
    answers: string | null = null,
  ): Promise<boolean> => {
    if (!prepared) return false;
    if (answers !== null) markAnswered(answers, true);
    const requestId = randomUUID();
    const id = `me:${requestId}`;
    let sent = false;
    const previews = await Promise.all(
      pictures.map((picture) => createComposerImageThumbnail(picture.file)),
    );
    setMessages((current) => [
      ...current,
      {
        id,
        from: "me",
        text,
        at: new Date().toISOString(),
        images: previews.filter((preview) => preview !== null),
      },
    ]);
    setSending((current) => [...current, requestId]);
    try {
      const attachments = await Promise.all(pictures.map((picture) => attachment(picture.file)));
      await runEnvironmentSpeech(
        requestSymonAsk(prepared, requestId, text, attachments, answers ?? undefined),
      );
      setWaiting((current) => [...current, requestId]);
      sent = true;
    } catch {
      setMessages((current) => current.filter((message) => message.id !== id));
      if (answers !== null) {
        markAnswered(answers, false);
        setDecided(null);
      }
      toastManager.add({ type: "error", title: gt`Symon did not get that` });
    }
    setSending((current) => current.filter((pending) => pending !== requestId));
    return sent;
  };

  const sendToChat = async (text: string, errand: EnvironmentSymonErrand) => {
    if (!prepared) return false;
    const requestId = randomUUID();
    const id = `me:${requestId}`;
    setMessages((current) => [
      ...current,
      { id, from: "me", text, at: new Date().toISOString(), errand },
    ]);
    return runEnvironmentSpeech(
      requestSymonAnswerChat(prepared, requestId, text, errand.threadId),
    ).then(
      () => true,
      () => {
        setMessages((current) => current.filter((message) => message.id !== id));
        toastManager.add({
          type: "error",
          title: gt`${{ title: errand.title }} did not get that`,
        });
        return false;
      },
    );
  };

  const picksCard = briefing?.waiting.find(({ fromCards }) => fromCards);
  const briefingBlock = briefing ? (
    <div
      ref={briefingTop}
      className={cn(
        "py-8",
        (briefingLast || staying) && messages.length > 0 && "min-h-[calc(100cqh-1.5rem)]",
      )}
    >
      <SymonBriefing
        briefing={briefing}
        showCards={
          picksCard === undefined || (decisions.includes(picksCard) && decision !== picksCard)
        }
      >
        <SymonDecisions
          waiting={decisions}
          now={decision}
          cards={briefing.cards}
          onFirst={setFirst}
          done={decided}
          onAnswer={(title, text, label) => {
            decide(label);
            void send(text, [], title);
          }}
          onReply={(title) => {
            setTo(null);
            setAbout(title);
          }}
          onReadAnswer={wrote ? () => setDeciding(null) : undefined}
        />
      </SymonBriefing>
    </div>
  ) : null;

  return (
    <>
      {props.children({ reachable, thinking })}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          ref={scroller}
          className="scrollbar-gutter-both @container-size relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto in-data-o8-card:mx-1.5"
        >
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-3 px-4 py-6">
            {messages.length === 0 && !briefed ? (
              <div className="flex justify-center py-24">
                <span
                  aria-hidden
                  className="size-20 rounded-full bg-radial from-primary/70 to-primary/10 motion-safe:animate-pulse"
                />
              </div>
            ) : null}
            {messages.map((message, index) => (
              <Fragment key={message.id}>
                {index === briefingAt ? briefingBlock : null}
                {message.from === "me" ? (
                  <div
                    data-symon-message="me"
                    className="flex max-w-[85%] flex-col items-end gap-1.5 self-end"
                  >
                    {message.errand ? (
                      <span className="max-w-full truncate text-xs text-muted-foreground">
                        {gt`To ${{ title: message.errand.title }}`}
                      </span>
                    ) : null}
                    {message.images && message.images.length > 0 ? (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {message.images.map((src) => (
                          <img
                            key={src}
                            src={src}
                            alt=""
                            className="size-24 rounded-xl border object-cover"
                          />
                        ))}
                      </div>
                    ) : message.pictures ? (
                      <span className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs text-muted-foreground">
                        <ImageIcon aria-hidden className="size-3.5" />
                        {gt`${plural({ count: message.pictures }, { one: part`${{ count: message.pictures }} picture`, other: part`${{ count: message.pictures }} pictures` })}`}
                      </span>
                    ) : null}
                    {message.text ? (
                      <div className="whitespace-pre-wrap wrap-break-word rounded-2xl bg-secondary px-3.5 py-2 text-sm leading-relaxed text-secondary-foreground">
                        {message.text}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div
                    data-symon-message="symon"
                    className={cn(
                      "min-w-0 max-w-full self-start text-sm",
                      message.kind === "update" && "text-muted-foreground",
                    )}
                  >
                    {(message.picture || message.page) && prepared ? (
                      <SymonSentPicture prepared={prepared} id={message.id} />
                    ) : null}
                    {message.errand && environmentId ? (
                      <SymonErrandBack
                        environmentId={environmentId}
                        errand={message.errand}
                        text={message.text}
                        onReply={writeTo}
                      />
                    ) : message.text ? (
                      <ChatMarkdown
                        text={message.text}
                        cwd={undefined}
                        isStreaming={false}
                        lineBreaks
                      />
                    ) : null}
                  </div>
                )}
              </Fragment>
            ))}
            {briefingAt === messages.length ? briefingBlock : null}
            {thinking ? (
              <span
                role="status"
                aria-label={gt`Symon is working`}
                className="size-2.5 self-start rounded-full bg-primary motion-safe:animate-pulse"
              />
            ) : null}
          </div>
        </div>
        {environmentId && symon?.out && outCount > 0 ? (
          <div className="px-4 pt-2.5">
            <SymonErrandsOut environmentId={environmentId} out={symon.out} onReply={writeTo} />
          </div>
        ) : null}
        <div className="px-4 not-empty:pt-2.5">
          <SymonCallBar />
        </div>
        {environmentId ? (
          <SymonComposer
            environmentId={environmentId}
            disabled={!prepared}
            autoFocus={props.autoFocus}
            about={about}
            to={to}
            onClear={() => {
              setAbout(null);
              setTo(null);
            }}
            onSend={async (text, pictures) => {
              if (to !== null) {
                setTo(null);
                const sent = await sendToChat(text, to);
                if (!sent) setTo(to);
                return sent;
              }
              if (about === null) setDeciding(null);
              else decide(text || about);
              setAbout(null);
              const words = about === null ? text : `${about}\n\n${text}`;
              const sent = await send(words, pictures, about);
              if (!sent) setAbout(about);
              return sent;
            }}
            onCall={
              SYMON_CALL_AVAILABLE && (call.state === null || call.state.phase === "ended")
                ? callSymon
                : undefined
            }
          />
        ) : null}
      </div>
    </>
  );
}

/** The same card, attach, voice and send controls as a thread's composer, addressed to Symon. */
// A picture never changes once sent, so each is read from the server once per page load.
const sentPictures = new Map<string, Promise<Sent | null>>();

type Sent =
  | { readonly kind: "image"; readonly src: string }
  | { readonly kind: "page"; readonly html: string };

/** A picture Symon sent, such as a chart, which opens full size in a new tab; or a page he made. */
function SymonSentPicture(props: {
  readonly prepared: Parameters<typeof requestSymonPicture>[0];
  readonly id: string;
}) {
  const gt = useGT();
  const [sent, setSent] = useState<Sent | null>(null);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- reads the picture's bytes from the server once
  useEffect(() => {
    let stopped = false;
    let pending = sentPictures.get(props.id);
    if (!pending) {
      pending = runEnvironmentSpeech(requestSymonPicture(props.prepared, props.id)).then(
        (picture): Sent =>
          picture.mime === "text/html"
            ? { kind: "page", html: symonPageHtml(picture.base64) }
            : { kind: "image", src: `data:${picture.mime};base64,${picture.base64}` },
        () => null,
      );
      sentPictures.set(props.id, pending);
    }
    void pending.then((next) => {
      if (!stopped) setSent(next);
    });
    return () => {
      stopped = true;
    };
  }, [props.prepared, props.id]);
  if (!sent) {
    return (
      <div className="mb-2 flex h-48 w-full max-w-md items-center justify-center rounded-xl border text-muted-foreground">
        <ImageIcon aria-hidden className="size-5" />
      </div>
    );
  }
  if (sent.kind === "page") {
    return (
      <iframe
        title={gt`Page from Symon`}
        srcDoc={sent.html}
        // Scripts only: no same-origin, forms, popups or top navigation.
        sandbox="allow-scripts"
        className="mb-2 block h-[26rem] w-[42rem] max-w-full rounded-xl border bg-white"
      />
    );
  }
  return (
    <a href={sent.src} target="_blank" rel="noreferrer" className="mb-2 block w-fit max-w-full">
      <img
        src={sent.src}
        alt={gt`Picture from Symon`}
        className="max-h-[28rem] max-w-full rounded-xl border bg-white object-contain"
      />
    </a>
  );
}

function SymonComposer(props: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly autoFocus: boolean | undefined;
  /** What of his the message answers. */
  readonly about: string | null;
  /** The chat the message goes straight to, past him. */
  readonly to: EnvironmentSymonErrand | null;
  /** Leaves both, so the message is a plain one to him. */
  readonly onClear: () => void;
  /** False when it did not get there. */
  readonly onSend: (text: string, pictures: ReadonlyArray<Picture>) => Promise<boolean>;
  /** Calls him; absent where calls cannot be placed and while one is on. */
  readonly onCall: (() => void) | undefined;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const [kept, setPictures] = useState<ReadonlyArray<Picture>>([]);
  // A chat gets words only. Pictures picked before stay for the next message to him.
  const pictures = props.to === null ? kept : [];
  const [over, setOver] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const speech = useTextFieldSpeech({
    environmentId: props.environmentId,
    ownerKey: "symon",
    text: draft,
    textareaRef: field,
    onTextChange: setDraft,
    disabled: props.disabled,
    offerSetup: true,
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- moves the keyboard to the message box when they choose to answer in words
  useEffect(() => {
    if (props.about !== null || props.to !== null) field.current?.focus({ preventScroll: true });
  }, [props.about, props.to]);
  const sendable = !props.disabled && (draft.trim().length > 0 || pictures.length > 0);

  const add = (files: ReadonlyArray<File>) => {
    if (props.to !== null) {
      toastManager.add({ type: "error", title: gt`Only Symon takes pictures here` });
      return;
    }
    const found = files.filter(isPicture);
    if (found.length < files.length)
      toastManager.add({ type: "error", title: gt`Symon takes pictures only` });
    if (found.length === 0) return;
    setPictures((current) => {
      const room = MAX_PICTURES - current.length;
      if (found.length > room)
        toastManager.add({
          type: "error",
          title: gt`Up to ${{ count: MAX_PICTURES }} pictures a message`,
        });
      return [...current, ...found.slice(0, room).map((file) => ({ id: randomUUID(), file }))];
    });
    field.current?.focus({ preventScroll: true });
  };

  const submit = async (words: string) => {
    const text = words.trim();
    if (props.disabled || (text.length === 0 && pictures.length === 0)) return;
    const sending = props.onSend(text, pictures);
    setDraft("");
    if (props.to === null) setPictures([]);
    if (await sending) return;
    setDraft((typed) => [text, typed].filter(Boolean).join("\n"));
    if (props.to === null) setPictures((picked) => [...pictures, ...picked].slice(0, MAX_PICTURES));
  };

  return (
    <form
      data-symon-composer=""
      className="px-4 pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (speech.blocksSubmission) speech.submitAfterDictation((text) => void submit(text));
        else void submit(draft);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        setOver(false);
        add([...event.dataTransfer.files]);
      }}
    >
      <input
        ref={picker}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(event) => {
          add([...(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
        }}
      />
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName()}>
            <ComposerNearRing />
            <div
              data-chat-composer-surface="true"
              className={cn(
                "rounded-2xl transition-[background-color] duration-200",
                over && "bg-accent/45 ring-1 ring-inset ring-primary/70",
              )}
            >
              {props.about !== null || props.to !== null ? (
                <div className="flex items-center gap-2 px-4 pt-3 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">
                    {props.to === null ? props.about : gt`To ${{ title: props.to.title }}`}
                  </span>
                  <Button
                    size="icon-tiny"
                    variant="ghost-muted"
                    aria-label={props.to === null ? gt`Not about this` : gt`Write to Symon`}
                    onClick={props.onClear}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              ) : null}
              {pictures.length > 0 ? (
                <ul className="flex flex-wrap gap-2 px-3 pt-3">
                  {pictures.map((picture) => (
                    <li
                      key={picture.id}
                      className="group/picture relative size-16 overflow-hidden rounded-xl border bg-muted"
                    >
                      <ComposerImageThumbnail
                        file={picture.file}
                        alt={picture.file.name}
                        className="size-full object-cover"
                        fallback={
                          <span className="flex size-full items-center justify-center text-muted-foreground">
                            <ImageIcon aria-hidden className="size-4" />
                          </span>
                        }
                      />
                      <button
                        type="button"
                        aria-label={gt`Remove ${{ name: picture.file.name }}`}
                        onClick={() =>
                          setPictures((current) => current.filter((item) => item.id !== picture.id))
                        }
                        className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-background/85 text-foreground opacity-0 transition-opacity group-hover/picture:opacity-100 focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <XIcon aria-hidden className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <textarea
                ref={field}
                autoFocus={props.autoFocus}
                value={draft}
                rows={1}
                aria-label={props.to === null ? gt`Message Symon` : gt`Message the chat`}
                placeholder={props.to === null ? gt`Message Symon` : gt`Message the chat`}
                readOnly={speech.freezesEditor}
                onChange={(event) => setDraft(event.target.value)}
                onPaste={(event) => {
                  const files = [...event.clipboardData.files];
                  if (files.length === 0) return;
                  event.preventDefault();
                  add(files);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                    return;
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }}
                className="field-sizing-content block max-h-60 min-h-12 w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-base outline-hidden placeholder:text-placeholder sm:text-sm"
              />
              <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
                {props.to === null ? (
                  <ComposerAttachButton onOpenPicker={() => picker.current?.click()} />
                ) : null}
                <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                  <TextFieldSpeechControls
                    size="default"
                    speech={speech}
                    disabled={props.disabled}
                  />
                  {props.onCall && props.to === null && !sendable && !speech.blocksSubmission ? (
                    // He is voice first: with nothing to send, the loudest thing here calls him.
                    <button
                      type="button"
                      aria-label={gt`Call Symon`}
                      disabled={props.disabled}
                      onClick={props.onCall}
                      className={cn(messageActionPillClassName, "h-10 px-5 sm:h-9")}
                    >
                      <PhoneIcon aria-hidden className="size-4" />
                      <T>Call</T>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      aria-label={gt`Send`}
                      disabled={!sendable && !speech.blocksSubmission}
                      className={cn(messageActionPillClassName, "size-10 sm:size-9")}
                    >
                      <ArrowUpIcon aria-hidden className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </form>
  );
}
