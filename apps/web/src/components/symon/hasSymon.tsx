import { useAtomValue } from "@effect/atom-react";
import type { ComponentType } from "react";

import { primaryServerConfigAtom } from "../../state/server";

/** Whether this computer can reach a Symon. Without one, nothing in the app mentions Symon. */
export const useHasSymon = () =>
  useAtomValue(primaryServerConfigAtom)?.environment?.capabilities.symon === true;

export function withSymon(Part: ComponentType) {
  return function WithSymon() {
    return useHasSymon() ? <Part /> : null;
  };
}
