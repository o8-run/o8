import { managedRuntimeModeDenial } from "@oper8/client-runtime/contract-labels";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { RuntimeMode } from "@oper8/contracts/providerPolicy";
import { useGT, useMessages } from "gt-react";

import { useManagedPolicy } from "../../state/managedPolicy";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function BotPermissionSelect(props: {
  readonly environmentId: EnvironmentId;
  readonly value: RuntimeMode;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const policy = useManagedPolicy(props.environmentId);
  const PickedIcon = runtimeModeConfig[props.value].icon;
  return (
    <Select
      value={props.value}
      onValueChange={(mode) => {
        if (mode !== null) props.onChange(mode);
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`What it may do`}>
        <PickedIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <SelectValue>{m(runtimeModeConfig[props.value].label)}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {runtimeModeOptions.map((mode) => {
          const { icon: Icon, label, description } = runtimeModeConfig[mode];
          const denied = managedRuntimeModeDenial(policy, mode, m);
          return (
            <SelectItem
              key={mode}
              value={mode}
              disabled={denied !== undefined}
              className="min-w-64"
            >
              <div className="grid gap-0.5">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  {m(label)}
                </span>
                <span className="text-xs leading-4 text-muted-foreground">
                  {denied ?? m(description)}
                </span>
              </div>
            </SelectItem>
          );
        })}
      </SelectPopup>
    </Select>
  );
}
