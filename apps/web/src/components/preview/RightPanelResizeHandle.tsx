import type { ComponentProps } from "react";
import { EdgeGrip, pointEdgeGrip } from "~/components/ui/edge-grip";
import type { ResizableWidthHandlers } from "~/hooks/useResizableWidth";
import { cn } from "~/lib/utils";

interface Props extends Pick<
  ComponentProps<"div">,
  "tabIndex" | "onKeyDown" | "aria-valuenow" | "aria-valuemin" | "aria-valuemax"
> {
  handlers: ResizableWidthHandlers;
  className?: string;
  label?: string;
}

export function RightPanelResizeHandle({ handlers, className, label, ...separatorProps }: Props) {
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      {...separatorProps}
      className={cn(
        "absolute inset-y-0 left-0 z-40 w-2 cursor-col-resize touch-none outline-none select-none",
        className,
      )}
      {...handlers}
      onPointerMove={(event) => {
        pointEdgeGrip(event, "y");
        handlers.onPointerMove(event);
      }}
    >
      <EdgeGrip along="y" />
    </div>
  );
}
