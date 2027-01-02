import type { EnvironmentId } from "@oper8/contracts/baseSchemas";

import { configuredHostedAppUrl } from "../hostedPairing";
import { readCachedCloudLinkState } from "./cloudLinkState";

/**
 * Where a copied thread link opens in oper8: the thread's machine on its o8 Connect address,
 * which serves the thread page to any browser that pairs with it. Without a Connect address
 * (not linked, or not read yet) it falls back to the build's hosted app.
 */
export function o8ThreadLinkOrigin(environmentId: EnvironmentId): string {
  const host = readCachedCloudLinkState({ environmentId })?.tunnelHostname?.trim();
  return host ? `https://${host}` : configuredHostedAppUrl();
}
