import { useAtomValue } from "@effect/atom-react";
import {
  O8_BOT_FACE_NAMES,
  O8_BOT_FACE_SIZE,
  o8BotEyes,
  o8BotFace,
  o8BotFaceDrawing,
  type O8BotMood,
  o8BotMood,
} from "@oper8/client-runtime/o8-bot-face";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import { O8_BOT_FACES, type O8Bot, type O8BotFace } from "@oper8/contracts/o8Bots";
import { useGT, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { o8BotPageAtom } from "../../state/o8BotPage";

/** A shape for the job, and two eyes for how it is going. It blinks once under the pointer. */
export function BotFace(props: {
  readonly face: O8BotFace;
  readonly mood?: O8BotMood;
  readonly className?: string;
}) {
  const { face, mood = "ready" } = props;
  return (
    <svg
      aria-hidden
      data-o8-bot-face={mood}
      viewBox={`0 0 ${O8_BOT_FACE_SIZE} ${O8_BOT_FACE_SIZE}`}
      className={cn("shrink-0 text-primary", props.className)}
    >
      <g fill="currentColor" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {o8BotFaceDrawing(face).body.map(({ d, stroke }) => (
          <path key={d} d={d} strokeWidth={stroke} />
        ))}
      </g>
      <g className="fill-primary-foreground">
        {o8BotEyes(face, mood).map(({ x, y, width, height }, side) => (
          <rect
            key={side === 0 ? "left" : "right"}
            data-o8-bot-eye
            style={{ x, y, width, height, rx: Math.min(width, height) / 2 }}
            className="origin-center transition-[x,y,width,height] duration-200 ease-out [transform-box:fill-box] motion-reduce:transition-none"
          />
        ))}
      </g>
    </svg>
  );
}

/** A bot's own face, with its eyes on what it does right now. */
export function LiveBotFace(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: O8Bot;
  readonly className?: string;
}) {
  const page = useAtomValue(o8BotPageAtom(props.environmentId)(props.bot.id));
  return (
    <BotFace
      face={o8BotFace(props.bot)}
      mood={o8BotMood(page)}
      {...(props.className === undefined ? {} : { className: props.className })}
    />
  );
}

export function BotFacePicker(props: {
  readonly shown: O8BotFace;
  readonly onPick: (face: O8BotFace) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div role="group" aria-label={gt`Face`} className="grid grid-cols-6 gap-1 sm:grid-cols-12">
      {O8_BOT_FACES.map((face) => {
        const picked = face === props.shown;
        return (
          <button
            key={face}
            type="button"
            aria-label={m(O8_BOT_FACE_NAMES[face])}
            aria-pressed={picked}
            className={cn(
              "flex aspect-square cursor-pointer items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              picked ? "bg-primary/15" : "hover:bg-accent",
            )}
            onClick={() => props.onPick(face)}
          >
            <BotFace face={face} className="size-7" />
          </button>
        );
      })}
    </div>
  );
}
