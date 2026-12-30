import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@oper8/client-runtime/environment";
import { filterSearchableThreads } from "@oper8/client-runtime/state/thread-search";
import { threadLinkMatcher } from "@oper8/client-runtime/thread-link-picker";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import { fileBasename } from "@oper8/shared/path";
import { normalizePreviewUrl } from "@oper8/shared/preview";
import { useGT } from "gt-react";
import {
  FileIcon,
  Globe2Icon,
  ImageIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  TypeIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { newMessageId, newThreadId } from "../../lib/utils";
import { readThreadShell, useProjects } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useProjectPathSearch, useThreadSearch } from "../../state/queries";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { textDirection } from "../../textDirection";
import { Command, CommandInput, CommandItem, CommandList } from "../ui/command";
import { PickerRowContent } from "../ui/picker-row-content";
import { Popover, PopoverPopup } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { useCanvasTools } from "./O8CanvasMenu";
import { useCardProject } from "./O8CardPane";
import { type PaneSpot, openCard, openChatHere, openWebCard } from "./canvasCardActions";
import type { TourTopic } from "./canvasTour";
import type { Point } from "./freeCanvas";
import { writeLabel } from "./freeCanvasActions";
import { useFreeCanvas } from "./freeCanvasStore";
import { MAIN_PANE, listPanes } from "./splitLayout";
import { useSplitLayoutStore } from "./splitLayoutStore";

const ICON = "size-4 text-muted-foreground";
const MOST_CHATS = 4;
/** Under the tools, so the whole list shows without scrolling. */
const RECENT_CHATS = 3;
const MOST_FILES = 3;
/** A name with a dot is as often a file, so a bare one needs an ending that is only a site's. */
const WEB_ADDRESS =
  /^(https?:\/\/\S+|(www\.|localhost\b)\S*|[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|app|ai|co|gov|edu)(:\d+)?(\/\S*)?)$/i;

/** One word is a name, maybe misspelt, and Enter on it must not start an agent. */
const isMessage = (text: string) => /\s|[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(text);

/** Where the list shows, and the point of the canvas things open at, or null for the best free spot. */
export interface OpenerSpot {
  readonly screen: Point;
  readonly at: Point | null;
}

interface Row {
  readonly key: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly run: () => void;
}

interface ToolRow extends Row {
  readonly topic: TourTopic;
}

/** Type a name on the empty canvas, and what is picked opens right there. */
export function CanvasOpener(props: {
  readonly spot: OpenerSpot | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly pickFiles: (spot: PaneSpot | null) => void;
  readonly onClose: () => void;
}) {
  const { spot: opened, threadRef } = props;
  const gt = useGT();
  const list = {
    spot: opened?.at ? { at: opened.at } : null,
    pickFiles: props.pickFiles,
    onClose: props.onClose,
  };
  return (
    <Popover open={opened !== null} onOpenChange={(open) => !open && props.onClose()}>
      {opened ? (
        <PopoverPopup
          align="start"
          sideOffset={0}
          padding="none"
          width="md"
          finalFocus={false}
          aria-label={gt`Open on the canvas`}
          anchor={{
            getBoundingClientRect: () => new DOMRect(opened.screen.x, opened.screen.y, 0, 0),
          }}
        >
          {threadRef ? (
            <OpenerInChat {...list} threadRef={threadRef} />
          ) : (
            <OpenerList {...list} threadRef={null} />
          )}
        </PopoverPopup>
      ) : null}
    </Popover>
  );
}

interface ListProps {
  readonly spot: PaneSpot | null;
  readonly pickFiles: (spot: PaneSpot | null) => void;
  readonly onClose: () => void;
}

/** With a chat open, its project's files can be found and a new chat starts beside it. */
function OpenerInChat(props: ListProps & { readonly threadRef: ScopedThreadRef }) {
  const { spot, threadRef } = props;
  const gt = useGT();
  const { cwd } = useCardProject(threadRef);
  const [query, setQuery] = useState("");
  const files = useProjectPathSearch(
    { environmentId: threadRef.environmentId, cwd, query, kind: "file" },
    20,
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  const startChat = async (text: string) => {
    const shell = readThreadShell(threadRef);
    if (!shell) return;
    const { modelSelection, runtimeMode, interactionMode } = shell;
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const title = text.slice(0, 80);
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection,
        titleSeed: title,
        runtimeMode,
        interactionMode,
        bootstrap: {
          createThread: {
            projectId: shell.projectId,
            title,
            modelSelection,
            runtimeMode,
            interactionMode,
            branch: shell.branch,
            worktreePath: shell.worktreePath,
            createdAt,
          },
        },
        createdAt,
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Could not start the chat` });
      return;
    }
    if (!openChatHere(scopedThreadKey(scopeThreadRef(threadRef.environmentId, threadId)), spot))
      toastManager.add({ type: "error", title: gt`The workspace is full` });
  };

  const text = query.trim();
  const matches = threadLinkMatcher(query);
  return (
    <OpenerList
      {...props}
      query={query}
      onQuery={setQuery}
      files={
        text === ""
          ? []
          : files.entries
              // The search is loose, and Enter on a sentence must start a chat, not open some file.
              .filter(({ path }) => matches(path))
              .slice(0, MOST_FILES)
              .map(({ path }) => ({
                key: `file:${path}`,
                icon: <FileIcon className={ICON} />,
                title: fileBasename(path),
                detail: path.includes("/") ? path : undefined,
                run: () => void openCard(threadRef, { kind: "files", path }, spot),
              }))
      }
      last={
        !isMessage(text)
          ? []
          : [
              {
                key: "new-chat",
                icon: <MessageSquarePlusIcon className={ICON} />,
                title: gt`New chat: ${{ message: text }}`,
                run: () => void startChat(text),
              },
            ]
      }
    />
  );
}

function OpenerList(
  props: ListProps & {
    readonly threadRef: ScopedThreadRef | null;
    readonly query?: string;
    readonly onQuery?: (query: string) => void;
    readonly files?: ReadonlyArray<Row>;
    readonly last?: ReadonlyArray<Row>;
  },
) {
  const { spot, threadRef, files = [], last = [] } = props;
  const gt = useGT();
  const [ownQuery, setOwnQuery] = useState("");
  const query = props.query ?? ownQuery;
  const text = query.trim();
  const tools = useCanvasTools(threadRef);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const projects = useProjects();
  // Brings in older settled threads whose title matches, which the shells may leave out.
  useThreadSearch(useConnectedEnvironmentIds(), query, { titlesOnly: true });
  const matches = threadLinkMatcher(query);

  const projectNames = new Map(
    projects.map(({ environmentId, id, title }) => [
      scopedProjectKey(scopeProjectRef(environmentId, id)),
      title,
    ]),
  );
  const mainKey = threadRef && scopedThreadKey(threadRef);
  const open = new Set(listPanes(useSplitLayoutStore((state) => state.root)));
  const away = useFreeCanvas((state) => state.away);
  const isOpen = (key: string) => (key === mainKey ? !away : open.has(key));
  const chats = filterSearchableThreads(shells)
    .filter(({ archivedAt, environmentId, id, title }) =>
      text === ""
        ? archivedAt === null && !isOpen(scopedThreadKey(scopeThreadRef(environmentId, id)))
        : archivedAt === null && matches(title),
    )
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, text === "" ? RECENT_CHATS : MOST_CHATS)
    .map((shell): Row => {
      const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
      return {
        key,
        icon: <MessageSquareIcon className={ICON} />,
        title: shell.title || gt`Untitled thread`,
        detail: projectNames.get(
          scopedProjectKey(scopeProjectRef(shell.environmentId, shell.projectId)),
        ),
        run: () => {
          if (!openChatHere(key === mainKey ? MAIN_PANE : key, spot))
            toastManager.add({ type: "error", title: gt`The workspace is full` });
        },
      };
    });
  const everyTool: ReadonlyArray<ToolRow> = [
    ...tools.map(({ kind, name, Icon, add }): ToolRow => ({
      topic: kind,
      key: `tool:${kind}`,
      icon: <Icon className={ICON} />,
      title: name,
      run: () => add(spot),
    })),
    {
      topic: "photo",
      key: "tool:photo",
      icon: <ImageIcon className={ICON} />,
      title: gt`Photo or video`,
      run: () => props.pickFiles(spot),
    },
    {
      topic: "text",
      key: "tool:text",
      icon: <TypeIcon className={ICON} />,
      title: gt`Text`,
      run: () => writeLabel({ at: spot && "at" in spot ? (spot.at ?? null) : null }),
    },
  ];
  const toolRows = everyTool.filter(({ title }) => matches(title));
  /** The start of a tool's name means the tool, whatever chats mention it. */
  const isNamed = ({ title }: Row) => title.toLowerCase().startsWith(text.toLowerCase());
  const page: ReadonlyArray<Row> =
    threadRef && WEB_ADDRESS.test(text)
      ? [
          {
            key: "page",
            icon: <Globe2Icon className={ICON} />,
            title: gt`Open ${{ address: text }}`,
            run: () =>
              void openWebCard(threadRef, normalizePreviewUrl(text), spot).then((id) => {
                if (id === null)
                  toastManager.add({ type: "error", title: gt`Could not open a web page` });
              }),
          },
        ]
      : [];
  const rows =
    text === ""
      ? [...toolRows, ...chats]
      : [
          ...page,
          ...toolRows.filter(isNamed),
          ...chats,
          ...toolRows.filter((row) => !isNamed(row)),
          ...(page.length > 0 ? [] : files),
          ...last,
        ];

  return (
    <Command
      mode="none"
      value={query}
      onValueChange={props.onQuery ?? setOwnQuery}
      aria-label={gt`Open on the canvas`}
    >
      <CommandInput placeholder={gt`Open here, or ask something new`} />
      {rows.length === 0 ? (
        <p className="px-4 pt-1 pb-3 text-xs text-muted-foreground">
          {gt`No match. A few words start a new chat.`}
        </p>
      ) : null}
      <CommandList className="max-h-96 overflow-y-auto">
        {rows.map((row) => (
          <CommandItem
            key={row.key}
            value={row.key}
            onClick={() => {
              props.onClose();
              row.run();
            }}
          >
            <PickerRowContent
              icon={row.icon}
              title={
                <span className="truncate" dir={textDirection(row.title)}>
                  {row.title}
                </span>
              }
            />
            {row.detail ? (
              <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
                {row.detail}
              </span>
            ) : null}
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
}
