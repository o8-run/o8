import { T, useGT } from "gt-react";
import { Undo2Icon } from "lucide-react";

import { isMacPlatform } from "../../lib/utils";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";

/** Sits in the emptied message box, where the words just were, while its line runs out. */
export function UndoSendButton({ onUndo }: { readonly onUndo: () => void }) {
  const gt = useGT();
  return (
    <div className="absolute end-2.5 top-2.5 z-22 overflow-hidden rounded-full transition-[opacity,translate] duration-200 ease-out starting:translate-y-1 starting:opacity-0">
      <Button
        size="xs"
        variant="glass"
        aria-label={gt`Undo send`}
        // Keeps the caret in the message box, where the text comes back.
        onPointerDown={(event) => event.preventDefault()}
        onClick={onUndo}
      >
        <Undo2Icon className="size-3.5" />
        <T>Undo send</T>
        <Kbd aria-hidden>{isMacPlatform(navigator.platform) ? "⌘Z" : "Ctrl Z"}</Kbd>
      </Button>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 origin-left scale-x-0 rounded-full bg-primary transition-transform duration-5000 ease-linear starting:scale-x-100 motion-reduce:hidden"
      />
    </div>
  );
}
