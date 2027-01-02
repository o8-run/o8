import type { ScheduledTaskId } from "@oper8/contracts/baseSchemas";
import { MIN_SCHEDULED_TASK_INTERVAL_MS } from "@oper8/contracts/scheduledTask";

/**
 * `/loop [interval] <prompt>`, as Claude Code reads it. Claude runs its own; other providers get
 * the same behavior from oper8's scheduled tasks, which the expanded prompt tells them to use.
 */
export type LoopCommand =
  | { readonly type: "usage" }
  | { readonly type: "stop" }
  | { readonly type: "fixed"; readonly everyMs: number; readonly prompt: string }
  | { readonly type: "dynamic"; readonly prompt: string };

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
const UNIT_WORDS: Readonly<Record<string, keyof typeof UNIT_MS>> = {
  s: "s",
  sec: "s",
  secs: "s",
  second: "s",
  seconds: "s",
  m: "m",
  min: "m",
  mins: "m",
  minute: "m",
  minutes: "m",
  h: "h",
  hr: "h",
  hrs: "h",
  hour: "h",
  hours: "h",
  d: "d",
  day: "d",
  days: "d",
};

const intervalMs = (count: string, unit: keyof typeof UNIT_MS) =>
  Math.max(MIN_SCHEDULED_TASK_INTERVAL_MS, Number(count) * UNIT_MS[unit]);

export function parseLoopCommand(message: {
  readonly text: string;
  readonly attachments?: ReadonlyArray<unknown> | undefined;
}): LoopCommand | null {
  if ((message.attachments?.length ?? 0) > 0) return null;
  const match = /^\/loop(?:\s+([\s\S]*))?$/iu.exec(message.text.trim());
  if (match === null) return null;
  const input = (match[1] ?? "").trim();
  if (/^(?:stop|cancel|off)$/iu.test(input)) return { type: "stop" };
  const leading = /^(\d+)([smhd])(?:\s+([\s\S]*))?$/u.exec(input);
  if (leading !== null) {
    const prompt = (leading[3] ?? "").trim();
    return prompt === ""
      ? { type: "usage" }
      : { type: "fixed", everyMs: intervalMs(leading[1]!, leading[2] as "s"), prompt };
  }
  const trailing = /^([\s\S]*?)\s+every\s+(\d+)\s*([a-z]+)\.?$/iu.exec(input);
  const unit = trailing === null ? undefined : UNIT_WORDS[trailing[3]!.toLowerCase()];
  if (trailing !== null && unit !== undefined && trailing[1]!.trim() !== "") {
    return { type: "fixed", everyMs: intervalMs(trailing[2]!, unit), prompt: trailing[1]!.trim() };
  }
  return input === "" ? { type: "usage" } : { type: "dynamic", prompt: input };
}

const loopTitle = (prompt: string) => {
  const line = prompt.split("\n")[0]!.trim();
  return `Loop: ${line.length > 60 ? `${line.slice(0, 59)}…` : line}`;
};

const cadence = (everyMs: number) =>
  everyMs % UNIT_MS.d === 0
    ? `${everyMs / UNIT_MS.d}d`
    : everyMs % UNIT_MS.h === 0
      ? `${everyMs / UNIT_MS.h}h`
      : `${Math.round(everyMs / UNIT_MS.m)}m`;

/** The prompt a provider without its own `/loop` receives in place of the command. */
export function loopCommandPrompt(
  command: LoopCommand,
  context: {
    readonly threadId: string;
    readonly now: string;
    readonly scheduledTaskId?: ScheduledTaskId | undefined;
  },
): string {
  const header = `[oper8 /loop. This thread is ${JSON.stringify(context.threadId)}. The time now is ${context.now}.]`;
  switch (command.type) {
    case "usage":
      return `${header}\nThe user typed /loop with no prompt. Reply only with the usage: \`/loop [interval] <prompt>\`, for example \`/loop 5m check the deploy\`, or \`/loop <prompt>\` to let you pace it, and \`/loop stop\` to end it.`;
    case "stop":
      return `${header}\nStop this thread's loops: call \`list_scheduled_tasks\`, then \`delete_scheduled_task\` for each task bound to this thread whose title starts with "Loop:". Say in one line what you stopped, or that nothing was looping.`;
    case "fixed":
      return [
        header,
        `Repeat a prompt every ${cadence(command.everyMs)} in this thread:`,
        `1. Call \`schedule_task\` with prompt ${JSON.stringify(command.prompt)}, schedule {"type":"interval","everyMs":${command.everyMs}}, bindToCurrentThread true and title ${JSON.stringify(loopTitle(command.prompt))}.`,
        "2. Confirm in one line what repeats and how often, and that `/loop stop` or Settings, Scheduled tasks ends it.",
        "3. Then do the prompt now:",
        "",
        command.prompt,
      ].join("\n");
    case "dynamic": {
      const id =
        context.scheduledTaskId === undefined ? null : JSON.stringify(context.scheduledTaskId);
      return [
        header,
        "Run this prompt now and pace the next pass yourself:",
        "",
        command.prompt,
        "",
        "When this pass is done, decide whether another pass is needed.",
        id === null
          ? `- If it is, call \`schedule_task\` with prompt ${JSON.stringify(`/loop ${command.prompt}`)}, schedule {"type":"once","runAt":"<ISO time>"}, bindToCurrentThread true and title ${JSON.stringify(loopTitle(command.prompt))}.`
          : `- If it is, call \`schedule_task\` with scheduledTaskId ${id}, enabled true and schedule {"type":"once","runAt":"<ISO time>"}, so this loop keeps one task.`,
        "  Pick the delay from what you are waiting on: as fast as that state really changes for CI or a deploy, 20 to 30 minutes when nothing specific is pending. Keep it between 1 minute and 1 hour.",
        id === null
          ? "- If the work is finished or cannot progress, schedule nothing."
          : `- If the work is finished or cannot progress, call \`delete_scheduled_task\` with scheduledTaskId ${id}.`,
        "End with one line: what this pass did, and when the next pass runs or that the loop ended.",
      ].join("\n");
    }
  }
}
