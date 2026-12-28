import * as Schema from "effect/Schema";

import { SnapShotKeyChord } from "./settings.ts";

export const O8DrawTalkConfig = Schema.Struct({
  /** Null leaves the feature without a shortcut. */
  shortcut: Schema.NullOr(SnapShotKeyChord),
});
export type O8DrawTalkConfig = typeof O8DrawTalkConfig.Type;

export const O8DrawTalkHearing = Schema.Struct({
  state: Schema.Literals(["starting", "listening", "off"]),
  /** 0 to 1. */
  level: Schema.Finite,
});
export type O8DrawTalkHearing = typeof O8DrawTalkHearing.Type;

export interface O8DrawTalkMark {
  readonly number: number;
  /** Which of the pictures it is on, from 0. */
  readonly picture: number;
  /** When it was drawn, in ms since the epoch. */
  readonly startedAt: number;
  readonly endedAt: number;
}

export type O8DrawTalkEvent =
  | { readonly type: "started" }
  | { readonly type: "cancelled" }
  /** The pen is down for good; the pictures follow. */
  | { readonly type: "finishing" }
  | {
      readonly type: "finished";
      readonly pictures: ReadonlyArray<Uint8Array<ArrayBuffer>>;
      readonly marks: ReadonlyArray<O8DrawTalkMark>;
    }
  | { readonly type: "needs-permission" }
  | { readonly type: "failed" };

export interface O8DrawTalkBridge {
  /** Resolves false when another app already owns the shortcut. */
  readonly configure: (config: O8DrawTalkConfig) => Promise<boolean>;
  readonly start: () => Promise<void>;
  readonly hearing: (hearing: O8DrawTalkHearing) => Promise<void>;
  readonly onEvent: (listener: (event: O8DrawTalkEvent) => void) => () => void;
}
