import { useGT } from "gt-react";
import { CheckIcon, XIcon } from "lucide-react";

import { SymonMark } from "../o8/O8Wordmark";
import {
  PillIcon,
  PillWindow,
  REST,
  useTitleWidth,
  useWindowSize,
  Wave,
} from "../symon/SymonCallPill";
import { useDictation } from "./dictateKey";

/** Over every app while Fn listens and writes. */
export function DictationPill() {
  const isOn = useDictation(({ phase }) => phase.kind !== "off");
  return isOn ? (
    <PillWindow>
      <Pill />
    </PillWindow>
  ) : null;
}

function Pill() {
  const gt = useGT();
  const phase = useDictation((state) => state.phase);
  const [label, gap, width] = useTitleWidth();
  useWindowSize(width, REST.height);
  const notices = {
    "nothing-heard": gt`Nothing heard`,
    "no-microphone": gt`Allow the microphone for this app, then try again.`,
    "no-words": gt`Couldn't turn that into words. Look in Voice settings.`,
    copied: gt`Copied. Press ⌘V to put it here.`,
  };
  return (
    <div
      data-symon-pill={phase.kind}
      style={{ width, height: REST.height }}
      className="mx-auto overflow-hidden border border-white/12 text-white"
    >
      <div className="flex h-10 items-center gap-2.5 pr-2 pl-3 text-sm font-medium">
        <SymonMark aria-hidden className="size-5 shrink-0" />
        <span ref={label} role="status" className="min-w-0 truncate">
          {phase.kind === "recording" ? (
            <Wave read={() => Promise.resolve({ mic: phase.level(), symon: 0 })} />
          ) : phase.kind === "writing" ? (
            gt`Writing it down`
          ) : phase.kind === "notice" ? (
            notices[phase.notice]
          ) : null}
        </span>
        <span ref={gap} className="flex-1" />
        {phase.kind === "recording" ? (
          <>
            <PillIcon label={gt`Cancel`} onClick={phase.cancel}>
              <XIcon aria-hidden />
            </PillIcon>
            {phase.handsFree ? (
              <PillIcon label={gt`Done`} onClick={phase.finish}>
                <CheckIcon aria-hidden />
              </PillIcon>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
