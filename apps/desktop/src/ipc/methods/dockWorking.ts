import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopAssets from "../../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_DOCK_WORKING_CHANNEL } from "../channels.ts";

/** Swaps the Dock icon for the lit one while agents work. Two still images: the Dock never animates. */
export const installDockWorking = Effect.fn("desktop.ipc.installDockWorking")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const app = yield* ElectronApp.ElectronApp;
  const assets = yield* DesktopAssets.DesktopAssets;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const working =
    environment.platform === "darwin"
      ? Option.getOrNull(
          yield* assets
            .resolveResourcePath("o8/dock-working.png")
            .pipe(Effect.orElseSucceed(() => Option.none<string>())),
        )
      : null;
  const developmentIcon = environment.isPackaged
    ? null
    : yield* assets.iconPaths.pipe(Effect.map(({ png }) => Option.getOrNull(png)));

  let lit = false;
  const light = (next: boolean) => {
    if (working === null || next === lit) return;
    lit = next;
    // Electron takes null to mean the bundle's own icon, which its types leave out.
    const icon = next ? working : developmentIcon;
    Electron.app.dock?.setIcon(icon as string);
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_DOCK_WORKING_CHANNEL,
      payload: Schema.Boolean,
      result: Schema.Void,
      handler: (next) => Effect.sync(() => light(next)),
    }),
  );
  // Without a window nothing can say when the work ends.
  yield* app.on("window-all-closed", () => light(false));
  yield* Effect.addFinalizer(() => Effect.sync(() => light(false)));
});
