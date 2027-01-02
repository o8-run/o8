import * as Schema from "effect/Schema";

import { SnapShotKeyChord } from "./settings.ts";

export const O8DrawTalkConfig = Schema.Struct({
  /** Null leaves the feature without a shortcut. */
  shortcut: Schema.NullOr(SnapShotKeyChord),
  recordShortcut: Schema.NullOr(SnapShotKeyChord),
});
export type O8DrawTalkConfig = typeof O8DrawTalkConfig.Type;

/** Pictures to draw on, or a movie of the screen to draw on while it runs. */
export const O8DrawTalkMode = Schema.Literals(["draw", "record"]);
export type O8DrawTalkMode = typeof O8DrawTalkMode.Type;

/** Which of the two shortcuts macOS gave us; false when another app holds it. */
export const O8DrawTalkShortcuts = Schema.Struct({ draw: Schema.Boolean, record: Schema.Boolean });
export type O8DrawTalkShortcuts = typeof O8DrawTalkShortcuts.Type;

export const O8DrawTalkHearing = Schema.Struct({
  state: Schema.Literals(["starting", "listening", "off"]),
  /** 0 to 1. */
  level: Schema.Finite,
  /** The movie is running. */
  recording: Schema.optionalKey(Schema.Boolean),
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
  | {
      readonly type: "started";
      /** The screen to make a movie of, as Chromium names it; null when only drawing. */
      readonly movieOf: string | null;
    }
  /** A password app came into view, or left it. */
  | { readonly type: "paused"; readonly paused: boolean }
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
  readonly configure: (config: O8DrawTalkConfig) => Promise<O8DrawTalkShortcuts>;
  /** Starts, or finishes what is under way. */
  readonly start: (mode: O8DrawTalkMode) => Promise<void>;
  readonly hearing: (hearing: O8DrawTalkHearing) => Promise<void>;
  readonly onEvent: (listener: (event: O8DrawTalkEvent) => void) => () => void;
}
