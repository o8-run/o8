import { useGT } from "gt-react";
import { useSyncExternalStore, type CSSProperties } from "react";

import {
  DEFAULT_O8_LOOK,
  O8_LOOK_RANGES,
  o8GlassAvailable,
  o8Look,
  o8LookActive,
  setO8Look,
  subscribeO8Look,
} from "../../o8Look";
import { MOVING, isMovingGround, setGround, useGround, useGrounds } from "../o8Split/canvasGround";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";

function LookSlider(props: {
  readonly id: "veil" | "card";
  readonly label: string;
  readonly unit: string;
  readonly value: number;
}) {
  const range = O8_LOOK_RANGES[props.id];
  const ratio = (props.value - range.min) / (range.max - range.min);
  const style = {
    "--settings-slider-progress": `${ratio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
  } as CSSProperties;
  return (
    <div className="flex w-full items-center gap-3 sm:w-52">
      <output
        className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
        htmlFor={`o8-look-${props.id}`}
      >
        {props.value}
        {props.unit}
      </output>
      <input
        aria-label={props.label}
        className="settings-slider min-w-0 flex-1"
        id={`o8-look-${props.id}`}
        max={range.max}
        min={range.min}
        onChange={(event) => setO8Look({ [props.id]: Number(event.currentTarget.value) })}
        step={range.step}
        style={style}
        type="range"
        value={props.value}
      />
    </div>
  );
}

/** The slow backgrounds behind the whole window; the still ones belong to the canvas's own menu. */
function MovingBackgroundRow() {
  const gt = useGT();
  const ground = useGround((state) => state.ground);
  const moving = useGrounds().filter((option) => isMovingGround(option.ground));
  const off = gt`Off`;
  return (
    <SettingsRow
      title={gt`Moving background`}
      description={gt`A slow drift behind the whole window, in your theme's colors. It rests while you use another app.`}
      control={
        <div className="w-full sm:w-40">
          <Select
            value={isMovingGround(ground) ? ground : "off"}
            onValueChange={(value) => setGround(MOVING.find((name) => name === value) ?? "dots")}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Moving background`}>
              <SelectValue>
                {moving.find((option) => option.ground === ground)?.name ?? off}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="off">{off}</SelectItem>
              {moving.map((option) => (
                <SelectItem key={option.ground} value={option.ground}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

/** Adjusters for oper8's glass window and workspace card. Renders only in the oper8 build. */
export function O8LookSettings() {
  const gt = useGT();
  const look = useSyncExternalStore(subscribeO8Look, o8Look, o8Look);
  if (!o8LookActive()) return null;
  const glass = look.glass && o8GlassAvailable();
  const reset = (key: "veil" | "card", label: string) =>
    look[key] !== DEFAULT_O8_LOOK[key] ? (
      <SettingResetButton
        ariaLabel={label}
        onClick={() => setO8Look({ [key]: DEFAULT_O8_LOOK[key] })}
      />
    ) : null;

  return (
    <SettingsSection id="appearance-glass" title={gt`Window`}>
      {o8GlassAvailable() ? (
        <SettingsRow
          title={gt`Glass window`}
          description={gt`Let the desktop show through the window.`}
          control={
            <Switch
              aria-label={gt`Glass window`}
              checked={look.glass}
              onCheckedChange={(checked) => setO8Look({ glass: Boolean(checked) })}
            />
          }
        />
      ) : null}
      <SettingsRow
        title={gt`Floating workspace`}
        description={gt`Keep a thin gap between the workspace and the window edge.`}
        control={
          <Switch
            aria-label={gt`Floating workspace`}
            checked={look.float}
            onCheckedChange={(checked) => setO8Look({ float: Boolean(checked) })}
          />
        }
      />
      <MovingBackgroundRow />
      <SettingsRow
        title={gt`Light type`}
        description={gt`Thinner text throughout, with nothing heavier than medium.`}
        control={
          <Switch
            aria-label={gt`Light type`}
            checked={look.lightType}
            onCheckedChange={(checked) => setO8Look({ lightType: Boolean(checked) })}
          />
        }
      />
      <SettingsRow
        title={gt`Open chats in the header`}
        description={gt`Keep the chats you were just in one click away, beside the title.`}
        control={
          <Switch
            aria-label={gt`Open chats in the header`}
            checked={look.deck}
            onCheckedChange={(checked) => setO8Look({ deck: Boolean(checked) })}
          />
        }
      />
      {glass ? (
        <>
          <SettingsRow
            title={gt`Window tint`}
            description={gt`Higher values darken the glass behind the sidebar.`}
            resetAction={reset("veil", gt`Reset window tint to default`)}
            control={<LookSlider id="veil" label={gt`Window tint`} unit="%" value={look.veil} />}
          />
          <SettingsRow
            title={gt`Workspace tint`}
            description={gt`Higher values make the workspace more solid.`}
            resetAction={reset("card", gt`Reset workspace tint to default`)}
            control={<LookSlider id="card" label={gt`Workspace tint`} unit="%" value={look.card} />}
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
