import { scopedThreadKey } from "@oper8/client-runtime/environment";
import {
  type AppInView,
  cacheClockWords,
  cacheCompactsFirst,
  cacheEndsSoon,
  cacheMinutesClock,
  cacheServesSelection,
  type CacheWindow,
  selectCacheWindow,
} from "@oper8/client-runtime/state/o8-cache-clock";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { ModelSelection } from "@oper8/contracts/modelSelection";
import type { ServerProvider } from "@oper8/contracts/server";
import { resolveIdleCompaction, type ServerSettings } from "@oper8/contracts/settings";
import { useMessages } from "gt-react";
import { ClockIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { isWindowInView, subscribeWindowInView } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { useThreadStructureValue } from "../../state/entities";
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import { useFreshSessionArmed } from "../chat/freshSessionArms";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

// A window that stayed in view while the computer slept only hears of it by its focus.
const windowInView = (view: Window): AppInView => ({
  inView: () => isWindowInView(view),
  subscribe: (listener) => {
    const unsubscribe = subscribeWindowInView(listener, view);
    view.addEventListener("focus", listener);
    return () => {
      unsubscribe();
      view.removeEventListener("focus", listener);
    };
  },
});

/** How long this chat stays cheap to continue. Nothing where that makes no difference. */
export function CacheClock(props: {
  readonly threadRef: ScopedThreadRef;
  readonly busy: boolean;
  readonly selection: Pick<ModelSelection, "instanceId" | "model">;
  readonly models: ServerProvider["models"];
  readonly settings: Pick<
    ServerSettings,
    "providerInstances" | "compactIdleThreads" | "idleCompaction"
  >;
}) {
  const window = useThreadStructureValue(props.busy ? null : props.threadRef, selectCacheWindow);
  const startsFresh = useFreshSessionArmed(scopedThreadKey(props.threadRef));
  if (window === null || startsFresh) return null;
  if (!cacheServesSelection(window, props.selection, props.models)) return null;
  return (
    <MinutesLeft
      environmentId={props.threadRef.environmentId}
      window={window}
      compacts={cacheCompactsFirst(
        window,
        resolveIdleCompaction(props.settings, window.instanceId),
      )}
    />
  );
}

function MinutesLeft(props: {
  readonly environmentId: EnvironmentId;
  readonly window: CacheWindow;
  readonly compacts: boolean;
}) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const clock = cacheMinutesClock(
    props.environmentId,
    props.window,
    windowInView(useOwnerWindow()),
  );
  const minutes = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  if (minutes === null) return null;
  const tokens = formatContextWindowTokens(props.window.tokens, locale);
  const words = cacheClockWords({ minutes, tokens, compacts: props.compacts }, m);
  const explained = `${words.left} ${words.after}`;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <ComposerControl
            size="xs"
            aria-label={explained}
            className={cn("tabular-nums", cacheEndsSoon(minutes) && "text-foreground")}
          />
        }
      >
        <ComposerControlIcon icon={ClockIcon} size="xs" />
        <span>{words.short}</span>
      </PopoverTrigger>
      <PopoverPopup tooltipStyle side="top" className="max-w-72 whitespace-normal">
        {explained}
      </PopoverPopup>
    </Popover>
  );
}
