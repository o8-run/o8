import { executeAtomQuery, runAtomCommand } from "@oper8/client-runtime/state/runtime";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { O8_NOTES_FILE } from "../../rightPanelStore";
import { projectEnvironment } from "../../state/projects";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";

const SAVE_DELAY_MS = 600;
const REFRESH_MS = 4000;
const NO_SKILLS = [] as const;
function noop() {}

/**
 * A repo's `o8.md`, edited as formatted text: headings, lists, quotes and checkboxes look
 * the way they read, and the file on disk stays plain markdown. Typing saves after a short
 * pause; replies that agents write into the file appear while nothing here is unsaved.
 */
export function NotesEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}) {
  const gt = useGT();
  const { environmentId, cwd } = props;
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const [text, setText] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [failed, setFailed] = useState(false);
  // What the file held when last read or written, and the text waiting to be written.
  const saved = useRef<string | null>(null);
  const pending = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flush = useRef<() => void>(noop);
  const queue = useRef<(next: string) => void>(noop);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Keeps the editor in step with a file on disk that agents also write: loads it, re-reads it on a timer, and flushes unsaved typing when the tab closes.
  useEffect(() => {
    let live = true;
    const target = {
      environmentId,
      input: { cwd, relativePath: O8_NOTES_FILE, allowMissing: true },
    };
    const write = (contents: string) => {
      saved.current = contents;
      void runAtomCommand(
        appAtomRegistry,
        projectEnvironment.writeFile,
        { environmentId, input: { ...target.input, contents } },
        { label: "Save repo notes", reportFailure: false },
      ).then((result) => {
        if (live && result._tag === "Failure") setFailed(true);
      });
    };
    flush.current = () => {
      const waiting = pending.current;
      if (!waiting) return;
      clearTimeout(waiting.timer);
      pending.current = null;
      write(waiting.text);
    };
    queue.current = (next: string) => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = { text: next, timer: setTimeout(() => flush.current(), SAVE_DELAY_MS) };
    };
    const read = async () => {
      // Unsaved typing wins; the file is read again once it has been written.
      if (pending.current) return;
      const result = await executeAtomQuery(appAtomRegistry, projectEnvironment.readFile(target), {
        label: "Read repo notes",
        reportFailure: false,
        refresh: true,
      });
      if (!live || pending.current) return;
      if (result._tag === "Failure") return setFailed(true);
      const contents = result.value.exists === false ? "" : result.value.contents;
      if (contents === saved.current) return;
      saved.current = contents;
      setFailed(false);
      setText(contents);
    };
    void read();
    const timer = setInterval(() => void read(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
      flush.current();
    };
  }, [environmentId, cwd]);
  if (text === null) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {failed ? gt`These notes could not be opened.` : gt`Opening notes…`}
      </p>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto px-5 py-4">
      <ComposerPromptEditorTiptap
        ariaLabel={gt`Repo notes`}
        editorRef={editorRef}
        value={text}
        cursor={cursor}
        richTextEnabled
        contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
        skills={NO_SKILLS}
        disabled={false}
        placeholder={gt`Notes for this repo. Agents read them and reply under each one.`}
        className="min-h-full"
        onChange={(next, nextCursor, _expanded, _mention, _contexts, textChanged) => {
          setCursor(nextCursor);
          if (!textChanged) return;
          setText(next);
          queue.current(next);
        }}
        onPaste={noop}
      />
      {failed ? (
        <p className="pt-2 text-xs text-destructive">{gt`The last change was not saved.`}</p>
      ) : null}
    </div>
  );
}
