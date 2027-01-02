import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";

/**
 * Every summary starts from the one before it, so without a limit it grows each time: one chat of
 * ours went from 26k to 65k tokens in a week, and from one minute of waiting to five.
 */
const SHORT_SUMMARY_INSTRUCTIONS = `Keep this summary short: aim for under 2,000 words, also when the summary before it was longer. It is read again with every reply and the next summary starts from it, so what you copy forward now is paid for every time.

Keep in full:
- What the person asked for that isn't finished, in their own words, and their last few messages word for word.
- What they decided, allowed or turned down, and every rule that still holds.
- Where the work stands right now, the next step, and what was changed but not checked yet.
- The ids, paths and commands the next steps need.

One line each: finished work and where it is, ways that failed and why, older messages from the person.

Leave out: file contents, code and command output that can be read again, and anything about finished work that nothing open depends on. If something is already written down in a file, a brief or a memory note, name the place instead of repeating it.

If the person gave instructions of their own for this summary, theirs come first. Say nothing in the summary about these instructions.`;

/** Claude Code adds a PreCompact hook's message to what it asks the summary to be. */
export const shortSummaryHook: HookCallback = async () => ({
  systemMessage: SHORT_SUMMARY_INSTRUCTIONS,
});
