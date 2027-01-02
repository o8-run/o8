import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { useGT } from "gt-react";
import { PauseIcon, PlayIcon, SquareIcon } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { readAloudChats, readAloudController } from "../../speech/readAloud";
import { textDirection } from "../../textDirection";
import { useReadAloudPlayer } from "../chat/ReadAloudBar";
import { VOICE_LEVEL_PILL_SURFACE, VoiceWaveform } from "../chat/VoiceInputPill";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { useReadAloudThread } from "./ReadAloudThreadLink";

/** The player on pages without one, such as Settings: the chat's name leads back to it. */
export function ReadAloudPill() {
  const chat = useSyncExternalStore(readAloudChats.subscribe, readAloudChats.getUnattended);
  return chat ? <AwayPill chat={chat} /> : null;
}

function AwayPill({ chat }: { readonly chat: ScopedThreadRef }) {
  const gt = useGT();
  const level = useReadAloudPlayer(true);
  const { title, label: back, open } = useReadAloudThread(chat);
  const { status } = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const paused = status === "paused";
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-100 flex justify-center px-4 [[data-voice-indicator]~&]:top-14">
      <div
        role="toolbar"
        aria-label={gt`Read aloud`}
        className={cn(
          VOICE_LEVEL_PILL_SURFACE,
          "pointer-events-auto flex max-w-full items-center gap-0.5 rounded-full p-0.5 [-webkit-app-region:no-drag]",
          "origin-top transition-[opacity,translate,scale] duration-260 ease-out starting:-translate-y-[3px] starting:scale-94 starting:opacity-0 motion-reduce:transition-none",
        )}
      >
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="sm-pill"
              variant="ghost"
              aria-label={back}
              onClick={open}
              className="min-w-0 shrink"
            />
          }
          label={back}
        >
          <span className="flex w-12 shrink-0">
            <VoiceWaveform level={paused ? 0 : level} />
          </span>
          <span className="max-w-48 truncate" dir={textDirection(title)}>
            {title}
          </span>
        </SharedTooltipTrigger>
        {status === "loading" ? (
          <span
            role="status"
            aria-label={gt`Preparing to read`}
            className="flex size-8 shrink-0 items-center justify-center sm:size-7"
          >
            <Spinner aria-hidden size="sm" tone="muted" />
          </span>
        ) : (
          <PillButton
            label={paused ? gt`Resume reading` : gt`Pause reading`}
            onClick={() =>
              paused ? void readAloudController.resume() : readAloudController.pause()
            }
          >
            {paused ? (
              <PlayIcon className="fill-current" />
            ) : (
              <PauseIcon className="fill-current" />
            )}
          </PillButton>
        )}
        <PillButton label={gt`Stop reading`} onClick={() => readAloudController.stop()}>
          <SquareIcon className="fill-current" />
        </PillButton>
      </div>
    </div>
  );
}

function PillButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm-pill"
          variant="ghost"
          aria-label={props.label}
          onClick={props.onClick}
          className="shrink-0"
        />
      }
      label={props.label}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}
