import type { O8CodeMapView } from "@oper8/contracts/o8CodeMap";
import type { ThreadId } from "@oper8/contracts/baseSchemas";
import { part as phrase, plural, useGT } from "gt-react";
import {
  ArrowUpIcon,
  ChevronRightIcon,
  EyeOffIcon,
  LayoutGridIcon,
  type LucideIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
} from "lucide-react";
import { Fragment } from "react";

import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function BarButton(props: {
  readonly label: string;
  readonly Icon: LucideIcon;
  readonly onClick: () => void;
  readonly side?: "top" | "bottom";
}) {
  const { label, Icon, side = "bottom" } = props;
  return (
    <SharedTooltipTrigger
      render={
        <Button variant="ghost-muted" size="icon-xs" aria-label={label} onClick={props.onClick}>
          <Icon />
        </Button>
      }
      label={label}
      side={side}
    />
  );
}

/** Where the map is, the way back up, who is working on this code, and the ways to put it back. */
export function CodeMapBar(props: {
  readonly view: O8CodeMapView;
  /** The level "Back up" leads to. */
  readonly above: string | null;
  readonly project: string;
  readonly canChange: boolean;
  readonly nameOf: (path: string) => string | undefined;
  readonly onGo: (path: string) => void;
  readonly onChat: (threadId: ThreadId) => void;
  readonly onArrange: () => void;
  readonly onUntuck: (path: string, name: string) => void;
}) {
  const { view, above, nameOf } = props;
  const { places, names, tucked } = view.arrangement;
  const gt = useGT();
  const trail = [{ path: "", name: props.project }, ...view.trail];
  const last = trail.at(-1);
  const count = view.workers.length;
  return (
    <div data-surface-subheader className="flex h-8 shrink-0 items-center gap-0.5 px-1">
      {above === null ? null : (
        <BarButton label={gt`Back up`} Icon={ArrowUpIcon} onClick={() => props.onGo(above)} />
      )}
      <nav aria-label={gt`Where you are`} className="flex min-w-0 flex-1 items-center">
        {trail.slice(0, -1).map(({ path, name }) => (
          <Fragment key={path}>
            <Button variant="ghost-muted" size="xs" onClick={() => props.onGo(path)}>
              <span className="max-w-32 truncate" dir={textDirection(name)}>
                {names[path] ?? name}
              </span>
            </Button>
            <ChevronRightIcon
              aria-hidden
              className="size-3 shrink-0 text-muted-foreground/60 rtl:rotate-180"
            />
          </Fragment>
        ))}
        {last ? (
          <span
            aria-current="location"
            className="min-w-0 truncate px-2 text-xs font-medium"
            dir={textDirection(last.name)}
          >
            {names[last.path] ?? last.name}
          </span>
        ) : null}
      </nav>
      {count === 0 ? null : (
        <Menu>
          <MenuTrigger render={<Button variant="ghost" size="xs" />}>
            <span aria-hidden className="size-2 rounded-full bg-primary" />
            {gt`${plural(
              { count },
              {
                one: phrase`${{ count }} chat working`,
                other: phrase`${{ count }} chats working`,
              },
            )}`}
          </MenuTrigger>
          <MenuPopup align="end">
            {view.workers.map(({ threadId, title, parts }) => (
              <MenuItem key={threadId} onClick={() => props.onChat(threadId)}>
                <MenuItemLabel dir={textDirection(title)}>
                  {title.trim() || gt`Untitled thread`}
                </MenuItemLabel>
                <MenuItemDetail>
                  {parts.flatMap((path) => nameOf(path) ?? []).join(", ") || gt`Not in this part`}
                </MenuItemDetail>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      {tucked.length === 0 || !props.canChange ? null : (
        <Menu>
          <MenuTrigger render={<Button variant="ghost-muted" size="xs" />}>
            <EyeOffIcon />
            {gt`Tucked away · ${{ count: tucked.length }}`}
          </MenuTrigger>
          <MenuPopup align="end">
            {tucked.map(({ path, name }) => (
              <MenuItem key={path} onClick={() => props.onUntuck(path, name)}>
                <MenuItemLabel dir={textDirection(name)}>
                  {gt`Bring back ${{ name: names[path] ?? name }}`}
                </MenuItemLabel>
                <MenuItemDetail dir="ltr">{path}</MenuItemDetail>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      {Object.keys(places).length === 0 || !props.canChange ? null : (
        <BarButton
          label={gt`Arrange automatically`}
          Icon={LayoutGridIcon}
          onClick={props.onArrange}
        />
      )}
    </div>
  );
}

/** How near the map is, in the corner away from where reading starts. */
export function CodeMapZoom(props: {
  readonly zoom: number;
  readonly onZoom: (by: number) => void;
  /** Set while the map is not whole in view. */
  readonly onFit: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <div
      role="toolbar"
      aria-label={gt`Zoom`}
      className="absolute right-2 bottom-2 z-4 flex cursor-default items-center rounded-lg border bg-popover/85 p-0.5 text-popover-foreground shadow-xs"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <BarButton
        label={gt`Zoom out`}
        Icon={MinusIcon}
        side="top"
        onClick={() => props.onZoom(0.8)}
      />
      <span className="w-9 text-center text-2xs text-muted-foreground tabular-nums">
        {`${Math.round(props.zoom * 100)}%`}
      </span>
      <BarButton
        label={gt`Zoom in`}
        Icon={PlusIcon}
        side="top"
        onClick={() => props.onZoom(1.25)}
      />
      {props.onFit ? (
        <BarButton
          label={gt`Show all of it`}
          Icon={MaximizeIcon}
          side="top"
          onClick={props.onFit}
        />
      ) : null}
    </div>
  );
}
