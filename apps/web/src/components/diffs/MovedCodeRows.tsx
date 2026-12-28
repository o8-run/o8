import type { MovedCodeFold } from "@oper8/client-runtime/moved-code";
import { useGT } from "gt-react";
import { CornerDownLeftIcon, CornerUpRightIcon, MoveIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle } from "../ui/toggle";
import type { MovedCode } from "./useMovedCode";

/** Shown only for a change that moved code. */
export function MovedCodeToggle({ movedCode }: { readonly movedCode: MovedCode }) {
  const gt = useGT();
  if (!movedCode.any) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          aria-label={gt`Hide moved code`}
          variant="ghost"
          size="sm"
          pressed={movedCode.hidden}
          onPressedChange={(pressed) => movedCode.setHidden(Boolean(pressed))}
        />
      }
      label={movedCode.hidden ? gt`Show moved code` : gt`Hide moved code`}
    >
      <MoveIcon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

/** What was left out under a line of a diff. A press puts it back. */
export function MovedCodeRows(props: {
  readonly folds: ReadonlyArray<MovedCodeFold>;
  readonly onShow: ((id: string) => void) | undefined;
}) {
  const gt = useGT();
  const words = ({ lines: count, direction, path, line }: MovedCodeFold) => {
    const file = path.slice(path.lastIndexOf("/") + 1);
    if (direction === "from") {
      return line === null
        ? gt`${{ count }} lines moved here from ${{ file }}`
        : gt`${{ count }} lines moved here from line ${{ line }}`;
    }
    return line === null
      ? gt`${{ count }} lines moved to ${{ file }}`
      : gt`${{ count }} lines moved to line ${{ line }}`;
  };
  return (
    <div className="font-sans">
      {props.folds.map((fold) => {
        const Icon = fold.direction === "from" ? CornerDownLeftIcon : CornerUpRightIcon;
        return (
          <button
            key={fold.id}
            type="button"
            onClick={() => props.onShow?.(fold.id)}
            className="group flex h-7 w-full cursor-pointer items-center gap-2 bg-muted/40 px-3 text-left text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">
              {words(fold)}
              {fold.reindented ? ` · ${gt`Indentation changed`}` : null}
            </span>
            <span className="ml-auto shrink-0">{gt({
              context: "verb, shows hidden lines",
            })`Show`}</span>
          </button>
        );
      })}
    </div>
  );
}
