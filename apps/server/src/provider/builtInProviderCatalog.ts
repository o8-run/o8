import type { ProviderDriverKind, ProviderInstanceId } from "@oper8/contracts/providerInstance";
import type { ServerProvider } from "@oper8/contracts/server";
import type * as Stream from "effect/Stream";
import type { ManagedServerProvider } from "@oper8/provider-core/server/snapshot";

export type ProviderSnapshotSource = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly getSnapshot: ManagedServerProvider["getSnapshot"];
  readonly refresh: ManagedServerProvider["refresh"];
  readonly streamChanges: Stream.Stream<ServerProvider>;
};
