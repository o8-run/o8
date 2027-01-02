import { terminalPathText } from "@oper8/client-runtime/terminal-path";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { SearchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type KeyboardEvent } from "react";

import { useTheme } from "../../hooks/useTheme";
import { basenameOfPath } from "../../pierre-icons";
import { useComposerPathSearch } from "../../state/queries";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "../ui/autocomplete";

/** Idea: @almonk's path finder for the shell, https://x.com/almonk/status/2103572918680645870 */
export function TerminalPathPicker(props: {
  readonly environmentId: EnvironmentId;
  readonly root: string;
  readonly isToggleShortcut: (event: globalThis.KeyboardEvent) => boolean;
  readonly onPick: (path: string) => void;
  /** `refocus` is false when the click that closed it already chose where to go. */
  readonly onClose: (refocus: boolean) => void;
}) {
  const { root, onPick, onClose } = props;
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [query, setQuery] = useState("");
  // Enter pressed before the answer for these letters: take its first match when it comes.
  const [enterFor, setEnterFor] = useState<string | null>(null);
  const search = useComposerPathSearch({
    environmentId: props.environmentId,
    cwd: root,
    query,
  });
  const entries = search.entries.filter(
    (entry) => terminalPathText({ root, path: entry.path, shellCwd: null }) !== null,
  );
  const first = entries[0];
  const settled = !search.isPending && search.searchedQuery === query.trim();

  const answer = enterFor === query && settled ? first?.path : undefined;
  const pick = useEffectEvent(onPick);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- types into the terminal once the server answers the search Enter was pressed for
  useEffect(() => {
    if (answer !== undefined) pick(answer);
  }, [answer]);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const native = event.nativeEvent;
    if (native.isComposing || native.keyCode === 229) return;
    const close = event.key === "Escape" || props.isToggleShortcut(native);
    if (!close && (event.key !== "Enter" || (settled && first))) return;
    event.preventDefault();
    event.stopPropagation();
    if (close) onClose(true);
    else if (!settled) setEnterFor(query);
  };

  return (
    <div
      // Over the drawer's split, new and close buttons, as the find bar is.
      className="pointer-events-auto absolute top-2 right-2 z-40 w-[min(22rem,calc(100%-1rem))] rounded-lg bg-popover"
      onKeyDownCapture={handleKeyDown}
    >
      <Autocomplete
        autoHighlight="always"
        keepHighlight
        mode="none"
        items={entries}
        itemToStringValue={(entry) => entry.path}
        open
        onOpenChange={(open, { reason }) => {
          if (open || (reason !== "outside-press" && reason !== "focus-out")) return;
          onClose(false);
        }}
        value={query}
        onValueChange={(value, { reason }) => {
          if (reason === "item-press") return;
          setQuery(value);
          setEnterFor(null);
        }}
      >
        <AutocompleteInput
          autoFocus
          aria-label={gt`Find a file for the terminal`}
          placeholder={gt`Find a file`}
          startAddon={<SearchIcon />}
          maxLength={256}
          spellCheck={false}
        />
        <AutocompletePopup align="end" className="w-(--anchor-width)">
          {entries.length > 0 ? (
            <AutocompleteList scrollAreaClassName="max-h-64">
              {entries.map((entry) => {
                const name = basenameOfPath(entry.path);
                const folder = entry.path.slice(0, -name.length).replace(/\/$/, "");
                return (
                  <AutocompleteItem
                    key={entry.path}
                    value={entry}
                    onClick={() => onPick(entry.path)}
                  >
                    <PierreEntryIcon
                      pathValue={entry.path}
                      kind={entry.kind}
                      theme={resolvedTheme}
                    />
                    <span className="max-w-3/5 shrink-0 truncate">{name.normalize("NFC")}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
                      {folder}
                    </span>
                  </AutocompleteItem>
                );
              })}
            </AutocompleteList>
          ) : (
            <p role="status" className="px-3 py-2 text-muted-foreground text-xs">
              {search.error ?? (settled ? <T>No matching files.</T> : <T>Searching…</T>)}
            </p>
          )}
        </AutocompletePopup>
      </Autocomplete>
    </div>
  );
}
