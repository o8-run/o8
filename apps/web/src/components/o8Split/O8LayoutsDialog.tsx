import { useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { deleteLayout, saveLayout } from "./layoutActions";
import {
  LAYOUT_NAME_MAX,
  showLayoutsDialog,
  useLayoutsDialog,
  useSavedLayouts,
} from "./savedLayouts";

/** Keeps the canvas under a name, and lets go of layouts kept before. */
export function O8LayoutsDialog(props: { readonly mainKey: string | null }) {
  const open = useLayoutsDialog((state) => state.open);
  return (
    <Dialog open={open} onOpenChange={showLayoutsDialog}>
      <DialogPopup className="max-w-md">
        <LayoutsForm mainKey={props.mainKey} />
      </DialogPopup>
    </Dialog>
  );
}

// The popup unmounts when closed, so each open starts with an empty name.
function LayoutsForm({ mainKey }: { readonly mainKey: string | null }) {
  const gt = useGT();
  const layouts = useSavedLayouts((state) => state.layouts);
  const [name, setName] = useState("");
  const replaces = layouts.some(
    (layout) => layout.name.toLowerCase() === name.trim().toLowerCase(),
  );
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() === "") return;
        saveLayout(name, mainKey);
        showLayoutsDialog(false);
      }}
    >
      <DialogHeader>
        <DialogTitle>{gt`Save this layout`}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-1.5">
          <Label htmlFor="o8-layout-name">{gt`Name`}</Label>
          <Input
            id="o8-layout-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={LAYOUT_NAME_MAX}
            autoFocus
          />
        </div>
        {layouts.length > 0 ? (
          <ul aria-label={gt`Saved layouts`} className="mt-4 grid gap-0.5">
            {layouts.map((layout) => (
              <li key={layout.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{layout.name}</span>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Remove ${{ name: layout.name }}`}
                  onClick={() => deleteLayout(layout)}
                >
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{gt`Cancel`}</DialogClose>
        <Button type="submit" disabled={name.trim() === ""}>
          {replaces ? gt`Replace` : gt`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}
