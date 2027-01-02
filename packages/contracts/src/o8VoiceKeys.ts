import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Right Option talks to Symon, right Command reads the selected text aloud, and Fn writes what is
 * said wherever the keyboard is.
 */
export type O8VoiceKey = "symon" | "read" | "dictate";

export const O8VoiceKeysConfig = Schema.Struct({
  symon: Schema.Boolean,
  dictate: Schema.Boolean,
  read: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type O8VoiceKeysConfig = typeof O8VoiceKeysConfig.Type;

export interface O8VoiceKeyEvent {
  readonly key: O8VoiceKey;
  /**
   * `down` comes at once and is followed by `held` and `up`, or by `tap` when it was let go right
   * away. `double` replaces the `down` of a second tap. `dropped` can follow `down` and `held`:
   * another key joined in, or Escape was pressed, so nothing was meant by it.
   */
  readonly step: "down" | "held" | "up" | "tap" | "double" | "dropped";
  /** One of this app's own windows has the keyboard. */
  readonly inFront: boolean;
}

export interface O8VoiceKeysBridge {
  readonly configure: (config: O8VoiceKeysConfig) => Promise<void>;
  /** While true, the page keeps running out of sight and Escape drops what is being said. */
  readonly recording: (recording: boolean) => Promise<void>;
  /** Writes where the keyboard is, in any app. False when macOS does not let this app do that. */
  readonly write: (text: string) => Promise<boolean>;
  /** The text selected where the keyboard is, in any app. Null when macOS does not allow it. */
  readonly selection: () => Promise<string | null>;
  readonly onKey: (listener: (event: O8VoiceKeyEvent) => void) => () => void;
}
