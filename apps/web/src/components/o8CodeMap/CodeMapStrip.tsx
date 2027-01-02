import type { O8CodeMapPart, O8CodeMapWorker } from "@oper8/contracts/o8CodeMap";
import type { ThreadId } from "@oper8/contracts/baseSchemas";
import { part as phrase, plural, useGT } from "gt-react";
import {
  CornerDownRightIcon,
  EllipsisIcon,
  EyeOffIcon,
  FileIcon,
  FilesIcon,
  MessageSquareIcon,
  PencilIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";

const NAMED = 3;

/** What the picked block is, who uses it, and what can be done about it. */
export function CodeMapStrip(props: {
  readonly part: O8CodeMapPart;
  readonly uses: ReadonlyArray<string>;
  readonly usedBy: ReadonlyArray<string>;
  readonly working: ReadonlyArray<O8CodeMapWorker>;
  readonly atTop: boolean;
  readonly canChange: boolean;
  readonly renaming: boolean;
  readonly onRenaming: (renaming: boolean) => void;
  readonly onRename: (name: string) => void;
  readonly onTuck: () => void;
  readonly onOpen: () => void;
  readonly onFiles: () => void;
  readonly onChat: (threadId: ThreadId) => void;
  readonly onNewChat: () => void;
  readonly onClose: () => void;
  /** The chats that changed it, as rows of a menu. */
  readonly chats: ReactNode;
}) {
  const { part } = props;
  const gt = useGT();
  const number = new Intl.NumberFormat(useFormattingLocale()).format;
  const [chatsOpen, setChatsOpen] = useState(false);
  /** Escape leaves the old name, though the field loses focus as it goes. */
  const calledOffRef = useRef(false);
  const listed = (names: ReadonlyArray<string>) => {
    const shown = names.slice(0, NAMED).join(", ");
    return names.length > NAMED
      ? gt`${{ names: shown }} and ${{ count: names.length - NAMED }} more`
      : shown;
  };
  const size = [
    // Docs and pictures have files but no lines of code.
    ...(part.lines === 0 && part.kind !== "file"
      ? []
      : [
          gt`${plural(
            { count: part.lines },
            {
              one: phrase`${{ lines: number(part.lines) }} line`,
              other: phrase`${{ lines: number(part.lines) }} lines`,
            },
          )}`,
        ]),
    ...(part.kind === "file"
      ? []
      : [
          gt`${plural(
            { count: part.files },
            {
              one: phrase`${{ files: number(part.files) }} file`,
              other: phrase`${{ files: number(part.files) }} files`,
            },
          )}`,
        ]),
  ].join(" · ");
  const links = [
    props.uses.length > 0 ? gt`Uses ${{ names: listed(props.uses) }}.` : undefined,
    props.usedBy.length > 0 ? gt`Used by ${{ names: listed(props.usedBy) }}.` : undefined,
  ].filter((line) => line !== undefined);
  return (
    <section
      aria-label={part.name}
      className={cn(
        "absolute inset-x-2 z-10 mx-auto flex max-w-2xl flex-col gap-1.5 rounded-xl border bg-popover p-2 pl-3 text-popover-foreground shadow-md",
        "transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none",
        props.atTop ? "top-2" : "bottom-2",
      )}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (!props.renaming) return props.onClose();
        calledOffRef.current = true;
        props.onRenaming(false);
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex min-w-0 items-center gap-2">
        {props.renaming ? (
          <form
            className="min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              event.currentTarget.querySelector("input")?.blur();
            }}
          >
            <Input
              autoFocus
              name="name"
              size="sm"
              defaultValue={part.name}
              maxLength={60}
              aria-label={gt`Name`}
              placeholder={gt`Its own name`}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => {
                if (!calledOffRef.current) props.onRename(event.currentTarget.value.trim());
                calledOffRef.current = false;
              }}
            />
          </form>
        ) : (
          <p className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="min-w-0 truncate text-sm font-medium" dir={textDirection(part.name)}>
              {part.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{size}</span>
          </p>
        )}
        <Button variant="ghost-muted" size="icon-xs" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon />
        </Button>
      </div>
      {part.about || links.length > 0 ? (
        <div className="flex flex-col gap-0.5 pr-2 text-xs text-muted-foreground">
          {part.about ? (
            <p className="line-clamp-2" dir={textDirection(part.about)}>
              {part.about}
            </p>
          ) : null}
          {links.length > 0 ? (
            <p className="line-clamp-2" dir="auto">
              {links.join(" ")}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="-ml-1.5 flex flex-wrap items-center gap-0.5">
        <Button variant="ghost" size="xs" onClick={props.onOpen}>
          {part.kind === "file" ? <FileIcon /> : <CornerDownRightIcon />}
          {part.kind === "file" ? gt`Open` : gt`Go in`}
        </Button>
        {part.kind === "file" ? null : (
          <Button variant="ghost" size="xs" onClick={props.onFiles}>
            <FilesIcon />
            {gt`Files`}
          </Button>
        )}
        <Menu open={chatsOpen} onOpenChange={setChatsOpen}>
          <MenuTrigger render={<Button variant="ghost" size="xs" />}>
            <MessageSquareIcon />
            {gt`Chats`}
          </MenuTrigger>
          <MenuPopup align="start">{chatsOpen ? props.chats : null}</MenuPopup>
        </Menu>
        <Button variant="ghost" size="xs" onClick={props.onNewChat}>
          <SquarePenIcon />
          {gt`New chat`}
        </Button>
        {props.canChange ? (
          <Menu>
            <MenuTrigger
              render={<Button variant="ghost-muted" size="icon-xs" aria-label={gt`More`} />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => props.onRenaming(true)}>
                <PencilIcon />
                {gt`Rename`}
              </MenuItem>
              <MenuItem onClick={props.onTuck}>
                <EyeOffIcon />
                {gt`Tuck away`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
        {props.working.map(({ threadId, title }) => (
          <Button key={threadId} variant="ghost" size="xs" onClick={() => props.onChat(threadId)}>
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />
            <span className="max-w-48 truncate" dir={textDirection(title)}>
              {title.trim() || gt`Working here`}
            </span>
          </Button>
        ))}
      </div>
    </section>
  );
}
