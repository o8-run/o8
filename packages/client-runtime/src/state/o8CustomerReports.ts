import {
  O8_CUSTOMER_REPORTS_WS_METHODS,
  type O8CustomerReport,
} from "@oper8/contracts/o8CustomerReports";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const LONGEST_TITLE = 120;

/** What the customer wrote: its first line as a title, and what that title leaves out. */
export const o8ReportWords = ({ text }: Pick<O8CustomerReport, "text">) => {
  const first = text.split("\n", 1)[0] ?? "";
  const line = Array.from(first);
  if (line.length <= LONGEST_TITLE) {
    return { title: first, rest: text.slice(first.length).trim() || null };
  }
  const cut = line.slice(0, LONGEST_TITLE - 1).join("");
  return { title: `${cut.trimEnd()}…`, rest: text };
};

/** What customers reported, per environment, and the owner's say in it. */
export function createO8CustomerReportsAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    live: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:o8-customer-reports:live",
      tag: O8_CUSTOMER_REPORTS_WS_METHODS.subscribe,
    }),
    move: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-customer-reports:move",
      tag: O8_CUSTOMER_REPORTS_WS_METHODS.move,
    }),
    setSite: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:o8-customer-reports:set-site",
      tag: O8_CUSTOMER_REPORTS_WS_METHODS.setSite,
    }),
  };
}
