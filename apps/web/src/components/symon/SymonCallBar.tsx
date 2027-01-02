import type { SymonCallState } from "@oper8/client-runtime/voice-input";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MicIcon, MicOffIcon, PhoneOffIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "../ui/button";
import {
  answerSymon,
  clearSymonCall,
  endSymonCall,
  interruptSymon,
  muteSymonCall,
  readSymonCallLevels,
  useSymonCall,
} from "./symonCall";
import { downloadSymonHearing, useSymonHearing } from "./symonHearing";

const LEVEL_MS = 100;

/** How the call is going, in a few words; null without one. */
export function useSymonCallStatus(): string | null {
  const gt = useGT();
  const { state: call, byKey } = useSymonCall();
  const hearing = useSymonHearing(({ missing }) => missing);
  if (!call) return null;
  if (call.failure === "no-words" && hearing) {
    const size = Math.round(hearing.model.size / 1024 / 1024);
    return {
      needed: gt`To hear you, Kokoro calls need a one-time ${{ size }} MB download.`,
      downloading: gt`Getting ready to hear you, ${{ percent: hearing.percent }}%`,
      failed: gt`The download didn't finish.`,
      ready: gt`Symon can hear you now. Press Call.`,
    }[hearing.phase];
  }
  if (call.phase === "ended")
    return call.failure === null
      ? null
      : {
          microphone: gt`Symon can't hear you. Allow the microphone for this app, then call again.`,
          "no-words": gt`Symon can't turn your voice into words here. Choose how in Voice settings.`,
          "no-answer": gt`Symon couldn't answer, so the call ended.`,
          dropped: gt`The call dropped.`,
        }[call.failure];
  if (byKey && !call.muted) return gt`Listening`;
  if (call.phase === "connecting") return byKey ? gt`Working on it` : gt`Calling Symon`;
  if (call.localPhase === "words") return gt`Writing down what you said`;
  if (!byKey && call.muted && call.localPhase !== "thinking" && !call.speaking) return gt`Muted`;
  if (call.hiccup === "no-words") return gt`He couldn't make out the words. Say it again.`;
  if (call.hiccup === "no-answer") return gt`He didn't answer that. Say it again.`;
  if (call.hiccup === "no-voice") return gt`Kokoro couldn't say that, so it's written here.`;
  if (call.speaking) return gt`Symon is talking`;
  if (call.localPhase === "hearing") return gt`Listening`;
  if (call.localPhase === "hearing-long") return gt`Still listening. Mute when you're done.`;
  if (call.asking || call.working) return gt`Working on it`;
  if (call.localPhase === "thinking") return gt`Thinking`;
  if (byKey) return gt`Hold right Option to go on`;
  return call.turns.length === 0 ? gt`Start talking` : gt`Your turn`;
}

/** Grows with whoever is talking. */
function CallLevel(props: { readonly state: SymonCallState }) {
  const dot = useRef<HTMLSpanElement>(null);
  const live = props.state.phase === "live";
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the call's loudness, which lives outside React
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      void readSymonCallLevels().then((levels) => {
        const level = Math.max(levels?.mic ?? 0, levels?.symon ?? 0);
        if (dot.current) dot.current.style.scale = String(1 + Math.min(1, level) * 1.4);
      });
    }, LEVEL_MS);
    return () => clearInterval(timer);
  }, [live]);
  return (
    <span aria-hidden className="flex size-6 shrink-0 items-center justify-center">
      <span
        ref={dot}
        className="size-2.5 rounded-full bg-primary transition-[scale] duration-100 motion-reduce:transition-none"
      />
    </span>
  );
}

/** The call with Symon, above his message box while it lasts or until its trouble is read. */
export function SymonCallBar() {
  const gt = useGT();
  const navigate = useNavigate();
  const { state: call, byKey } = useSymonCall();
  const status = useSymonCallStatus();
  const hearing = useSymonHearing(({ missing }) => missing?.phase ?? null);
  if (!call || status === null) return null;
  const ended = call.phase === "ended";
  const note = ended
    ? null
    : call.fellBack
      ? gt`GPT live couldn't open, so this call is on Kokoro.`
      : call.billed
        ? gt`This call is charged to your OpenAI key.`
        : null;
  return (
    <div
      data-symon-call={call.phase}
      className="mx-auto mb-2 flex w-full max-w-(--chat-content-max-width) flex-col rounded-2xl border bg-card"
    >
      {call.question ? (
        <div className="flex flex-wrap items-center gap-2 border-b py-2.5 pr-2 pl-4">
          <span role="status" className="min-w-40 flex-1 text-sm text-pretty">
            {call.question.text}
          </span>
          <span className="flex max-w-full items-center gap-2">
            <Button onClick={() => answerSymon(true)}>{call.question.yes}</Button>
            <Button variant="outline" onClick={() => answerSymon(false)}>
              {gt`Not yet`}
            </Button>
          </span>
        </div>
      ) : null}
      <div className="flex items-center gap-2 py-2 pr-2 pl-3">
        {ended ? null : <CallLevel state={call} />}
        <div className="flex min-w-0 flex-1 flex-col">
          <span role="status" className="text-sm font-medium">
            {status}
          </span>
          {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        </div>
        {call.failure === "no-words" && (hearing === "needed" || hearing === "failed") ? (
          <Button variant="outline" onClick={() => void downloadSymonHearing()}>
            {hearing === "failed" ? gt`Try again` : gt`Download`}
          </Button>
        ) : null}
        {call.failure === "no-words" && hearing === null ? (
          <Button
            variant="outline"
            onClick={() => {
              clearSymonCall();
              void navigate({ to: "/settings/voice", hash: "voice-transcription-destination" });
            }}
          >
            {gt`Set up`}
          </Button>
        ) : null}
        {ended ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Dismiss`}
            onClick={() => clearSymonCall()}
          >
            <XIcon aria-hidden />
          </Button>
        ) : (
          <>
            {call.localPhase === "speaking" ? (
              <Button variant="outline" aria-label={gt`Interrupt`} onClick={() => interruptSymon()}>
                <SquareIcon aria-hidden />
                {gt`Interrupt`}
              </Button>
            ) : null}
            {byKey ? null : (
              <Button
                variant="outline"
                aria-pressed={call.muted}
                onClick={() => muteSymonCall(!call.muted)}
              >
                {call.muted ? <MicOffIcon aria-hidden /> : <MicIcon aria-hidden />}
                {call.muted ? gt`Unmute` : gt`Mute`}
              </Button>
            )}
            <Button onClick={() => endSymonCall()}>
              <PhoneOffIcon aria-hidden />
              {gt`End`}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
