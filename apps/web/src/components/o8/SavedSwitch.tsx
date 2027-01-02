import type { EnvironmentQueryView } from "../../state/query";
import { Skeleton } from "../ui/skeleton";
import { Switch } from "../ui/switch";

/** The switch of a setting the server holds. Until the server says, it is neither on nor off. */
export function SavedSwitch<A, E>(props: {
  readonly saved: EnvironmentQueryView<A, E>;
  /** Undefined when this server does not have the setting. */
  readonly read: (data: A) => boolean | undefined;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const { data, error } = props.saved;
  if (data === null && error === null) {
    return <Skeleton shape="pill" className="h-5.5 w-9.5 sm:h-4.5 sm:w-7.5" />;
  }
  const checked = data === null ? undefined : props.read(data);
  return (
    <Switch
      aria-label={props.label}
      checked={checked ?? false}
      disabled={checked === undefined || props.disabled === true}
      onCheckedChange={props.onChange}
    />
  );
}
