import {
  type NoticeMark,
  PICTURE_ROWS,
  type ThreadNotice,
} from "@oper8/client-runtime/state/o8-run-story";

import { DiffStatLabel } from "../chat/DiffStatLabel";

const TONES: Readonly<Record<NonNullable<NoticeMark>, string>> = {
  added: "fill-success",
  removed: "fill-destructive",
  good: "fill-success",
  bad: "fill-destructive",
  waiting: "fill-warning",
};
const CELL = 7;

/** Idea: @pitus_'s notices that draw the change, https://x.com/pitus_/status/2125619571705196849 */
export function NoticePicture({
  notice: { changes, picture },
}: {
  readonly notice: Pick<ThreadNotice, "changes" | "picture">;
}) {
  const width = (picture.length / PICTURE_ROWS) * CELL - 2;
  return (
    <div className="flex min-w-16 flex-col items-center gap-1.5">
      <svg
        aria-hidden
        viewBox={`0 0 ${width} ${PICTURE_ROWS * CELL - 2}`}
        width={width}
        className="shrink-0"
      >
        {picture.map((mark, index) => (
          <rect
            // oxlint-disable-next-line react/no-array-index-key -- a square is its place in the grid
            key={index}
            x={Math.floor(index / PICTURE_ROWS) * CELL}
            y={(index % PICTURE_ROWS) * CELL}
            width={CELL - 2}
            height={CELL - 2}
            rx={1.5}
            className={mark ? TONES[mark] : "fill-foreground/10"}
          />
        ))}
      </svg>
      {changes ? (
        <DiffStatLabel {...changes} layout="inline" className="text-3xs leading-none" />
      ) : null}
    </div>
  );
}

/** Which chat it is about, and what went wrong. */
export function NoticeDetail({
  title,
  reason,
}: {
  readonly title: string;
  readonly reason: string | null;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="line-clamp-2">{title}</span>
      {reason ? <span className="line-clamp-2 opacity-80">{reason}</span> : null}
    </span>
  );
}
