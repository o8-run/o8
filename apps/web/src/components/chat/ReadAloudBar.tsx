import { READ_ALOUD_SKIP_SECONDS } from "@oper8/client-runtime/read-aloud";
import { READ_ALOUD_SPEEDS } from "@oper8/contracts/readAloud";
import { use, useEffect, useState, useSyncExternalStore } from "react";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SquareIcon,
  type LucideIcon,
} from "lucide-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { readAloudChats, readAloudController } from "../../speech/readAloud";
import {
  readAloudAway,
  returnToReadAloud,
  subscribeReadAloudAway,
} from "../../speech/readAloudHighlight";
import { ReadAloudThreadLink } from "../o8ReadAloud/ReadAloudThreadLink"; // oper8
import { SELECTION_READING_ID } from "../o8VoiceKeys/readKey"; // oper8
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HiddenThreadContext } from "./backgroundThread"; // oper8
import { ComposerBanner } from "./ComposerBanner";
import { VoiceWaveform } from "./VoiceInputPill";

/** What every player does while it shows: follows the loudness and makes way for other media. */
export function useReadAloudPlayer(shown: boolean) {
  const view = useOwnerWindow();
  const [level, setLevel] = useState(0);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Follows the playing audio's loudness, which only the player reports.
  useEffect(() => (shown ? readAloudController.subscribeLevel(setLevel) : undefined), [shown]);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Holds a document listener that pauses reading when a page video or audio starts.
  useEffect(() => {
    if (!shown) return;
    // Media events do not bubble, so only a capture listener hears every page video start.
    // The read-aloud audio is never in the document, so it does not pause itself.
    const pauseForMedia = () => readAloudController.pause();
    view.document.addEventListener("play", pauseForMedia, true);
    return () => view.document.removeEventListener("play", pauseForMedia, true);
  }, [shown, view]);
  return level;
}

/** Tucked above the composer while a reply is read: what it is doing, how loud, how fast. */
export function ReadAloudBar() {
  const gt = useGT();
  const speedFormat = new Intl.NumberFormat(useFormattingLocale());
  const state = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const away = useSyncExternalStore(subscribeReadAloudAway, readAloudAway);
  const settings = useClientSettings((value) => value.readAloud);
  // The reply can be one of a thread that is off screen by now.
  const elsewhere = useSyncExternalStore(readAloudChats.subscribe, readAloudChats.getAway);
  const hiddenThread = use(HiddenThreadContext);
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- Tells the pill for pages without a player that this one is on screen.
  useEffect(() => (hiddenThread ? undefined : readAloudChats.showPlayer()), [hiddenThread]);
  const shown =
    state.id !== SELECTION_READING_ID && // oper8
    (state.status === "loading" || state.status === "playing" || state.status === "paused");
  const level = useReadAloudPlayer(shown);
  if (!shown) return null;
  const paused = state.status === "paused";
  const toggle = paused ? gt`Resume reading` : gt`Pause reading`;
  return (
    <ComposerBanner.Attachment className="transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none">
      <ComposerBanner.Root role="toolbar" aria-label={gt`Read aloud`}>
        <ComposerBanner.Row>
          <ComposerBanner.Content className="gap-1.5">
            <BarButton
              label={gt`Back 10 seconds`}
              onClick={() => void readAloudController.skip(-READ_ALOUD_SKIP_SECONDS)}
            >
              <SkipIcon icon={RotateCcwIcon} />
            </BarButton>
            <BarButton
              label={toggle}
              onClick={() =>
                paused ? void readAloudController.resume() : readAloudController.pause()
              }
            >
              {paused ? (
                <PlayIcon className="fill-current" />
              ) : (
                <PauseIcon className="fill-current" />
              )}
            </BarButton>
            <BarButton
              label={gt`Ahead 10 seconds`}
              onClick={() => void readAloudController.skip(READ_ALOUD_SKIP_SECONDS)}
            >
              <SkipIcon icon={RotateCwIcon} />
            </BarButton>
            {/* Trimmed to its capitals, so centering lines the letters up with the icon, not the line box. */}
            <span className="min-w-0 truncate py-1 font-medium [text-box:trim-both_cap_alphabetic]">
              {state.status === "loading"
                ? gt`Preparing to read`
                : paused
                  ? gt`Paused`
                  : gt`Reading aloud`}
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="flex-nowrap">
            {elsewhere ? (
              <ReadAloudThreadLink thread={elsewhere} />
            ) : away ? (
              <Badge
                variant="info"
                size="control"
                render={<button type="button" onClick={returnToReadAloud} />}
              >
                {away === "above" ? <ArrowUpIcon /> : <ArrowDownIcon />}
                {gt`Jump to current`}
              </Badge>
            ) : null}
            <div className="flex w-12 items-center @max-[300px]:hidden">
              <VoiceWaveform level={paused ? 0 : level} />
            </div>
            {/* As wide as the widest speed, so picking one never moves the waveform. */}
            <div className="flex w-18 justify-end">
              <Select
                value={String(settings.speed)}
                onValueChange={(value) => {
                  const speed = Number(value);
                  void updateClientSettings({ readAloud: { ...settings, speed } });
                  void readAloudController.setSpeed(speed);
                }}
              >
                <SelectTrigger size="compact" variant="ghost" aria-label={gt`Read-aloud speed`}>
                  <SelectValue>{speedFormat.format(settings.speed)}×</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {READ_ALOUD_SPEEDS.map((speed) => (
                    <SelectItem key={speed} value={String(speed)}>
                      {speedFormat.format(speed)}×
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <BarButton label={gt`Stop reading`} onClick={() => readAloudController.stop()}>
              <SquareIcon className="fill-current" />
            </BarButton>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/** The turning arrow every player uses, with its seconds inside. */
function SkipIcon({ icon: Icon }: { readonly icon: LucideIcon }) {
  return (
    <span className="relative grid place-items-center">
      <Icon className="size-4.5" strokeWidth={1.75} />
      <span aria-hidden className="absolute pt-px text-5xs leading-none font-bold tabular-nums">
        {READ_ALOUD_SKIP_SECONDS}
      </span>
    </span>
  );
}

function BarButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={props.label}
            onClick={props.onClick}
          >
            {props.children}
          </Button>
        }
      />
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}
