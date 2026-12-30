import { selectBigChatTokens } from "@oper8/client-runtime/state/o8-cache-clock";
import type { ModelOnceModel, ModelOnceProvider } from "@oper8/client-runtime/state/o8-model-once";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import { T, useGT } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { useThreadStructureValue } from "../../state/entities";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";

const HOLD_MS = 450;
const HOLD_SLOP_PX = 8;

export interface SendModelMenuProps {
  readonly threadRef: ScopedThreadRef;
  /** Read when the menu opens, so typing never builds the list. */
  readonly choices: () => ReadonlyArray<ModelOnceProvider>;
  readonly onSend: (selection: ModelSelection) => void;
}

/**
 * Around the send button: hold it, right-click it, or press an arrow key on it, and pick the model
 * that answers this one message.
 * Idea: press-and-hold send from Naman Kedia (@kedia_naman) and Jesse Chand (@jessechand),
 * https://x.com/JustinBleuel/status/2061516207019188581
 */
export function SendModelMenu(
  props: SendModelMenuProps & { readonly disabled: boolean; readonly children: ReactNode },
) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [choices, setChoices] = useState<ReadonlyArray<ModelOnceProvider>>([]);
  const [open, setOpen] = useState(false);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  // From the hold until its finger or mouse button is up again, whose click must neither send
  // nor close the menu it opened.
  const held = useRef(false);

  const show = () => {
    if (props.disabled) return false;
    const next = props.choices();
    if (next.length === 0) return false;
    setChoices(next);
    setOpen(true);
    return true;
  };
  const endPress = () => {
    if (press.current === null) return;
    window.clearTimeout(press.current.timer);
    press.current = null;
  };

  return (
    <span
      ref={anchor}
      className="inline-flex [-webkit-touch-callout:none]"
      onPointerDownCapture={(event) => {
        endPress();
        held.current = false;
        if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
        const { clientX: x, clientY: y } = event;
        const timer = window.setTimeout(() => {
          press.current = null;
          held.current = show();
          if (!held.current) return;
          const release = () => window.setTimeout(() => (held.current = false));
          window.addEventListener("pointerup", release, { once: true, capture: true });
        }, HOLD_MS);
        press.current = { x, y, timer };
      }}
      onPointerMove={(event) => {
        if (press.current === null) return;
        const { x, y } = press.current;
        if (Math.hypot(event.clientX - x, event.clientY - y) > HOLD_SLOP_PX) endPress();
      }}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      onPointerLeave={endPress}
      onClickCapture={(event) => {
        if (!held.current) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onContextMenu={(event) => {
        endPress();
        if (open || show()) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        if (show()) event.preventDefault();
      }}
    >
      {props.children}
      <Menu
        open={open}
        onOpenChange={(next) => {
          if (next || !held.current) setOpen(next);
        }}
      >
        <MenuPopup anchor={anchor} align="end" side="top" className="min-w-52">
          <Choices {...props} choices={choices} />
        </MenuPopup>
      </Menu>
    </span>
  );
}

function Choices(props: {
  readonly threadRef: ScopedThreadRef;
  readonly choices: ReadonlyArray<ModelOnceProvider>;
  readonly onSend: (selection: ModelSelection) => void;
}) {
  const tokens = useThreadStructureValue(props.threadRef, selectBigChatTokens);
  const locale = useFormattingLocale();
  const gt = useGT();
  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>
          <T>Only for this message</T>
        </MenuGroupLabel>
        {props.choices.map((provider) => {
          const models = provider.models.map((model) => (
            <ModelRow key={model.key} model={model} onSend={props.onSend} />
          ));
          return provider.own ? (
            models
          ) : (
            <MenuSub key={provider.instanceId}>
              <MenuSubTrigger>{provider.name}</MenuSubTrigger>
              <MenuSubPopup>{models}</MenuSubPopup>
            </MenuSub>
          );
        })}
      </MenuGroup>
      {tokens === null ? null : (
        <p className="max-w-60 px-2 pt-1 pb-1.5 text-muted-foreground text-xs">
          {gt`Another model reads this whole chat first, ${{ tokens: formatContextWindowTokens(tokens, locale) }} tokens.`}
        </p>
      )}
    </>
  );
}

function ModelRow(props: {
  readonly model: ModelOnceModel;
  readonly onSend: (selection: ModelSelection) => void;
}) {
  const { model } = props;
  if (model.efforts.length < 2) {
    return (
      <MenuItem onClick={() => props.onSend(model.selection)}>
        {model.name}
        {model.current ? <InUse /> : null}
      </MenuItem>
    );
  }
  return (
    <MenuSub>
      <MenuSubTrigger>
        {model.name}
        {model.current ? <InUse /> : null}
      </MenuSubTrigger>
      <MenuSubPopup>
        {model.efforts.map((effort) => (
          <MenuItem key={effort.key} onClick={() => props.onSend(effort.selection)}>
            {effort.name}
            {effort.current ? <InUse /> : null}
          </MenuItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}

const InUse = () => (
  <MenuItemDetail>
    <T context="the model or effort this chat uses now">In use</T>
  </MenuItemDetail>
);
