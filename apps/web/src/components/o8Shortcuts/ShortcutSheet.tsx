import { useAtomValue } from "@effect/atom-react";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@oper8/contracts/keybindings";
import { useNavigate } from "@tanstack/react-router";
import { type Msg, msg, useGT, useMessages } from "gt-react";
import { useEffect, useRef } from "react";

import { dispatchCommandPalette } from "../../commandPaletteStore";
import { isElectron } from "../../env";
import {
  effectiveShortcutsForCommand,
  formatShortcutKeyParts,
  shortcutContextForCommand,
} from "../../keybindings";
import { isMacPlatform } from "../../lib/utils";
import { defineO8WebFeature } from "../../o8/webFeature";
import { registerCommands, registerMenuAction } from "../../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../../state/server";
import {
  DEFAULT_RECORD_SHORTCUT,
  drawTalkBridge,
  useDrawTalkSettings,
} from "../o8DrawTalk/drawTalkSettings";
import { useFreeCanvas } from "../o8Split/freeCanvasStore";
import { useVoiceKeysBridge, useVoiceKeysSettings } from "../o8VoiceKeys/voiceKeysSettings";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { Kbd, KbdGroup } from "../ui/kbd";
import { showShortcuts, useShortcutSheet } from "./shortcutSheetStore";

/** The keys worth knowing. Settings → Keybindings has all of them. */
const GROUPS: ReadonlyArray<{
  readonly title: string | Msg;
  readonly rows: ReadonlyArray<readonly [KeybindingCommand, string | Msg]>;
}> = [
  {
    title: msg("Get around"),
    rows: [
      ["commandPalette.toggle", msg("Find anything")],
      ["filePicker.toggle", msg("Open a file")],
      ["terminal.insertPath", msg("Type a file path in the terminal")],
      ["thread.next", msg("Next chat")],
      ["thread.jump.1", msg("Jump to a chat")],
      ["navigation.back", msg("Go back")],
      ["view.reopenClosed", msg("Reopen what you closed")],
    ],
  },
  {
    title: msg("In a chat"),
    rows: [
      ["chat.new", msg("New chat")],
      ["composer.dictation", msg("Talk instead of type")],
      ["modelPicker.toggle", msg("Change the model")],
      ["chat.find", msg("Find in this chat")],
      ["thread.stop", msg("Stop the agent")],
      ["thread.settle", msg("Settle this chat")],
      ["thread.undo", msg("Take back what you just did or sent")],
    ],
  },
  {
    title: msg("Show or hide"),
    rows: [
      ["sidebar.toggle", msg("Chat list")],
      ["rightPanel.toggle", msg("Side panel")],
      ["diff.toggle", msg("Changes")],
      ["preview.toggle", msg("Browser")],
      ["terminal.toggle", msg("Terminal")],
      ["usage.open", msg("Usage")],
    ],
  },
];

/** The shortest key it has now, or null when it has none here. Chats 1 to 9 are one row. */
function keysFor(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand,
): readonly string[] | null {
  const options = { context: { isDesktop: isElectron, isWeb: !isElectron } };
  const keys = effectiveShortcutsForCommand(keybindings, command, {
    context: shortcutContextForCommand(keybindings, command, options),
  })
    .map((shortcut) => formatShortcutKeyParts(shortcut))
    .reduce<readonly string[] | null>(
      (best, parts) => (best === null || parts.length < best.length ? parts : best),
      null,
    );
  if (command !== "thread.jump.1" || keys?.at(-1) !== "1") return keys;
  return [...keys.slice(0, -1), "1–9"];
}

function Keys({ parts }: { readonly parts: readonly string[] }) {
  return (
    <KbdGroup>
      {parts.map((part, index) => (
        <Kbd key={index === parts.length - 1 ? "key" : part}>{part}</Kbd>
      ))}
    </KbdGroup>
  );
}

function Group(props: {
  readonly title: string;
  readonly rows: ReadonlyArray<{ readonly label: string; readonly keys: readonly string[] }>;
}) {
  if (props.rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="pb-1 text-xs text-muted-foreground">{props.title}</h3>
      <dl className="flex flex-col gap-1">
        {props.rows.map(({ label, keys }) => (
          <div key={label} className="flex min-h-6 items-center justify-between gap-4 text-sm">
            <dt>{label}</dt>
            <dd className="shrink-0">
              <Keys parts={keys} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Sheet() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const canvas = useFreeCanvas((state) => state.free);
  const [drawTalk] = useDrawTalkSettings();
  const hasVoiceKeys = useVoiceKeysBridge() !== undefined;
  const [voiceKeys] = useVoiceKeysSettings();
  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const shift = isMacPlatform(navigator.platform) ? "⇧" : "Shift";
  const drag = gt({ context: "mouse gesture on a key cap" })`Drag`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Keyboard shortcuts`}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="gap-x-10 sm:columns-2 *:mb-6 *:break-inside-avoid">
          {GROUPS.map((group) => (
            <Group
              key={group.rows[0]![0]}
              title={m(group.title)}
              rows={group.rows.flatMap(([command, label]) => {
                const keys = keysFor(keybindings, command);
                return keys ? [{ label: m(label), keys }] : [];
              })}
            />
          ))}
          {canvas ? (
            <Group
              title={gt`On the canvas`}
              rows={[
                { label: gt`Move around`, keys: [drag] },
                {
                  label: gt`Zoom`,
                  keys: [mod, gt({ context: "mouse gesture on a key cap" })`Scroll`],
                },
                {
                  label: gt`Add a card`,
                  keys: [gt({ context: "mouse gesture on a key cap" })`Double-click`],
                },
                {
                  label: gt`Everything else`,
                  keys: [gt({ context: "mouse gesture on a key cap" })`Right-click`],
                },
                { label: gt`Pick several cards`, keys: [shift, drag] },
              ]}
            />
          ) : null}
          <Group
            title={gt`In any app`}
            rows={[
              ...(hasVoiceKeys && voiceKeys.symon
                ? [{ label: gt`Hold and talk to Symon`, keys: [gt`Right Option`] }]
                : []),
              ...(hasVoiceKeys && voiceKeys.read
                ? [{ label: gt`Read the selected text`, keys: [gt`Right Command`] }]
                : []),
              ...(hasVoiceKeys && voiceKeys.dictate
                ? [{ label: gt`Hold and write by talking`, keys: ["Fn"] }]
                : []),
              ...(drawTalkBridge() && drawTalk.enabled
                ? [
                    { label: gt`Draw and talk`, keys: formatShortcutKeyParts(drawTalk.shortcut) },
                    {
                      label: gt`Record the screen`,
                      keys: formatShortcutKeyParts(
                        drawTalk.recordShortcut ?? DEFAULT_RECORD_SHORTCUT,
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            useShortcutSheet.setState({ open: false });
            void navigate({ to: "/settings/keybindings" });
          }}
        >
          {gt`See or change all of them`}
        </Button>
      </DialogFooter>
    </>
  );
}

function ShortcutSheetHost() {
  const open = useShortcutSheet((state) => state.open);
  const popupRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- listens for the shortcut and for the desktop Help menu
  useEffect(() => {
    const dispose = [
      registerCommands({
        "shortcuts.show": (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          dispatchCommandPalette({ _tag: "SetOpen", open: false });
          useShortcutSheet.setState((state) => ({ open: !state.open }));
        },
      }),
      registerMenuAction("show-shortcuts", showShortcuts),
    ];
    return () => {
      for (const stop of dispose) stop();
    };
  }, []);

  return (
    <Dialog open={open} onOpenChange={(next) => useShortcutSheet.setState({ open: next })}>
      <DialogContent ref={popupRef} initialFocus={popupRef} className="max-w-2xl">
        <Sheet />
      </DialogContent>
    </Dialog>
  );
}

export const O8ShortcutsWebFeature = defineO8WebFeature({
  id: "shortcuts",
  host: ShortcutSheetHost,
});
