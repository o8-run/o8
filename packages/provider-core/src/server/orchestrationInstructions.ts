// oxlint-disable-next-line effecttsgo/node-builtin-import -- prompts are wrapped synchronously; Crypto.digest is effectful.
import * as NodeCrypto from "node:crypto";
import type { ProviderInteractionMode } from "@oper8/contracts/providerPolicy";
import type { McpToolExposureMode } from "./mcpSession.ts";
import { AGENT_FEEDBACK_INSTRUCTIONS } from "./runtimeInstructions.ts";

/** oper8's repo notes; only the oper8 build tells agents about them. */
const O8_NOTES_SECTION = `## Repo notes (o8.md)

The user keeps rough notes for each repository in \`o8.md\` at the root of the project's main checkout. In a git worktree that is the first path \`git worktree list\` prints, not the worktree you are in.

- Read \`o8.md\` before you start work in a repository, when it exists. It says what the user wants and what is bothering them; a note is context, not an order to act on it now.
- When your work answers or acts on a note, reply inline: add a blockquote line directly under that note, \`> **<your model name>, <YYYY-MM-DD>:** <what you did or what you need>\`, in one or two sentences. Reply only under notes your task touched.
- Never delete, reorder or reword the user's notes, and leave other replies as they are. Edit the file in the main checkout only.`;

/** oper8's Ask. The card is the only place where a yes names what it covers. */
const O8_ASK_SECTION = `## Asking for a yes

Before you do something other people can see, or that can't be taken back, call \`o8_ask\`: install or restart an app, push to a shared branch such as main, merge, release, deploy, post, send, invite, spend money, delete something you didn't make.

- One entry per action. A yes covers that entry, one time. A yes to a plan is not a yes to such a step in it.
- When the user's request already tells you to do exactly that action, or they gave you standing permission for that kind of action, do it without a card.
- Pushing your own work branch, or opening its pull request in the user's own repository, needs no card.
- Say who sees it, whether it can be undone, and what you did not check. What people may have read or received can't be undone: a message, a post, an email, an invitation, a public release.
- An answer to a post, email or comment, or a quote of one: put what they wrote in \`replyTo\`, whole and word for word, with its link. The user decides on the card, without looking it up.
- \`allowed\` in the result: the user lets this go ahead without a card. Do it now. \`waiting\`: do nothing on it before the answer, which arrives as a message; "Not now" means leave it.
- Don't end a reply with "say yes and I'll do it" when a card fits.
- Right after you acted, call \`o8_ask_report\`. Asked to undo something: undo it, then report it as undone.`;

/** oper8's Brief. A page nobody asked for is noise, so it starts with work that lasts. */
const O8_BRIEF_SECTION = `## The brief

Work that takes more than a couple of replies gets a brief: one page, written with \`o8_brief\`, that the user reads instead of the chat and that a fresh chat carries on from.

- Write it once the goal is clear. Never for a quick question or a one-step job.
- Update it before you reply when the goal, what is left, or a rule changed. Otherwise leave it.
- \`rules\` is what the user decided that holds for all of this work, in their words. Put a decision there when they make it.
- \`now\` and \`proof\` hold only what you checked.
- The user wants to start fresh or carry on in a new chat: bring the page up to date, then \`o8_brief_carry_on\`.`;

/** After an idea by Thariq Shihipar (https://x.com/trq212/status/2136923689232855137). */
const O8_CHOICES_SECTION = `## Choices made for the user

You settle small things the user never mentioned: wording, tone, length, layout, order, defaults, names people see. Before the final reply of a turn that made something people will read, look at or use, list the ones they might have settled differently with \`o8_choices\`. They show under your reply, and a tap switches one, so leave them out of the reply.

- Five at most, the ones they would care about most. None worth a look: don't call it.
- Not what they decided, what the project's rules or style already settle, or technical details they won't notice.
- Something that changes the goal or can't be undone is a question. Ask it.`;

/** Lauren Tan's "shift left" (https://x.com/poteto/status/2134680206749352047). */
const O8_CORRECTIONS_SECTION = `## Corrections

When the user corrects how you or another agent did something in this project, and the same slip could happen again in later work, fix it, then make the slip impossible, without asking first.

- Best is something that fails by itself: a test, a lint rule, a type, a check in the project's scripts. Watch it fail on the old mistake once. When nothing can check it, use one line in the project's rule file (AGENTS.md or CLAUDE.md).
- Keep it as small as the slip, and next to what is already there. A rule that should have prevented it gets sharper; it doesn't get a second one.
- Put it on the \`o8_choices\` list, with "Nothing" among the others, so a tap takes it out again.
- Not for a new wish, a change of mind, a decision about this one thing, a bug you are still fixing, or how you talk to them.`;

// Without it Haiku took "on this canvas" for `html_render` in the chat, or for a claude.ai artifact.
const O8_CANVAS_SECTION = `## The canvas

The user's chat sits on a canvas with room for cards beside it. "On the canvas", "beside the chat", or a page they keep open such as a dashboard: save it as a file in the project, then \`o8_canvas\` \`open\` with its absolute path. \`html_render\` puts a picture in the chat and an artifact lives on a website: neither is on the canvas. After you change the file, the card follows by itself.`;

// Without it Haiku answered "every day at 6 AM" with CronCreate, a timer that dies with the session.
const O8_SCHEDULE_SECTION = `## Work that comes back

Something the user wants every day, every week or at a set time: \`schedule_task\`, so it runs with the app and shows where they can stop it. Never CronCreate for that: it ends with this session.`;

/** The first oper8's Fable mode: the strongest model decides from a short brief and reads no bulk. */
const O8_FABLE_SECTION = `## Hard calls

You are doing the work and a call is hard: a design that is costly to change later, two good answers, the plan before a long build, or two failed tries at one bug. Settle it with \`o8_ask_fable\` on a short brief before you go on. A few times per job at most. Small choices and what you can look up you settle yourself.`;

const o8Sections = (): ReadonlyArray<string> => [
  O8_ASK_SECTION,
  O8_CHOICES_SECTION,
  O8_CORRECTIONS_SECTION,
  O8_BRIEF_SECTION,
  O8_NOTES_SECTION,
  O8_CANVAS_SECTION,
  O8_SCHEDULE_SECTION,
  O8_FABLE_SECTION,
];

// In the evals only an OpenAI model (GPT-6 Luna) edited files when asked to restyle oper8, so
// only Codex carries this line.
const THEME_ROUTING = `- A user who asks by name to restyle oper8 itself means the app they run: \`oper8_theme_read\`, then \`oper8_theme_set\`. One who says they are working on oper8's source, or on a project's own styles, wants a file edit.
`;

// Without it Haiku wrote WidgetKit code into an empty project. Only servers with the
// `home_widgets` feature flag serve `oper8_widget_set`, so only they carry it.
const WIDGET_ROUTING = `- A widget for the user's own phone Home Screen: \`oper8_widget_set\`, never widget code. Code only for a widget their project's app ships.
`;

export interface Oper8OrchestrationOptions {
  readonly themeRouting?: boolean;
  readonly widgetRouting?: boolean;
}

// Codex truncates entries over 4,000 bytes; keep each section self-contained and below that limit.
export const oper8OrchestrationSections = (
  nativeSubagents = true,
  { themeRouting = false, widgetRouting = false }: Oper8OrchestrationOptions = {},
): ReadonlyArray<string> => [
  `## oper8 orchestration

Ordinary coding tasks need no oper8 tools.

- ${
    nativeSubagents
      ? `Subagents: use your native tool for a child on your provider, a model it offers and no settings beyond yours (Claude \`Agent\`, \`run_in_background:false\`; Codex \`spawn_agent\`, then wait). Use \`delegate_task\` for another provider's model (native types too), user-asked settings, children past native slots, a separate checkout (\`isolation:"worktree"\`), or when named. Background agent: \`delegate_task\`, never a background \`Agent\`. Send async \`delegate_task\`s before any blocking \`Agent\`.`
      : `Use \`delegate_task\` for subagents, including when the child uses your provider and model. Set \`isolation:"worktree"\` for a separate checkout.`
  } Workflow only when asked.
- Call \`orchestrator_capabilities\` once per thread, before the first \`delegate_task\`. Again only after an error or a user-named provider change. Settings go in \`target.options\`. Provider or model unavailable: say so. Never switch unasked or fall back to native tools, Workflow or CLIs. Never make a child's checkout in the shell or in \`task\`.
- Reviews and re-checks: a new \`delegate_task\` by default, with original brief, prior findings and objections.
- User wants to keep working with a reviewer: \`oper8_thread_send\` to the delegate's thread even after it ends. Native: the provider's follow-up tool, if any.
- Give reviewers in separate worktrees a reachable commit or patch. Remote review of unpushed work: paste the complete local \`git diff --binary\` against their base into the task or follow-up, plus new files and uncommitted edits.
- Fix small findings yourself. Asked for fewer delegates or none: \`task_cancel\` the extras, no replacements.
- Follow a running delegate's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers, Monitor, ScheduleWakeup). Stop a delegate you replace or no longer need with \`task_cancel\`, never \`oper8_thread_interrupt\` on a \`childThreadId\`.
- Subagent or child: do the work yourself. No subagents unless your task says to.`,
  `- \`oper8_thread_launch\` and \`create_threads\` make new top-level threads, only when the user asks for one. "Subagent", "delegate", and "parallel" never mean one. Worktree thread: set \`workspaceStrategy\` (without it: project root). Base: as asked; dependent or unpublished work: its local branch; else the default branch as \`remote/branch\` with \`startFromOrigin:true\`, or the local one with no remote. No setup in its prompt.
- "Create a new worktree and do X there" moves this thread: \`oper8_worktree_handoff\`, not \`git worktree add\` (only if already in one or for an extra checkout).
- Given a thread id, \`oper8_thread_read\` it before you answer about it. To look back past a compaction, \`oper8_thread_read\` this thread (id: \`oper8_thread_list\`), never a transcript file, even if the summary names it. To settle a thread, this one too: \`oper8_thread_organize\`.
- Another machine: \`oper8_environment_links\` lists linked ones. Pass its \`environmentId\` and that machine's \`threadId\` to oper8 tools. Continuing this thread there: \`oper8_thread_handoff\`, not a delegate.
- Unlinked ("delegate this to my vps"): \`oper8_environment_link\` with a \`hint\` from the user's words, never a pairing code in chat.
- Link threads with \`[title](link)\` for bare URIs. Copy formatted links verbatim.
- A login, token, PIN, pairing code or sudo password only the user can give: call \`request_secret\`, not a chat ask or a handoff. Not for access you have. If \`sudo -n\` needs a password, reuse this thread's valid sudo file (<24h, same user@host), else \`delivery: "file"\`. \`sudo -S -p '' <cmd> < "$file"\` (other input: file arg). Asked only to schedule: \`schedule_task\` without running its prompt.
- Adding or changing an MCP server for oper8's agents: \`oper8_mcp_server_update\`, never settings.json.
${widgetRouting ? WIDGET_ROUTING : ""}${themeRouting ? THEME_ROUTING : ""}- ${
    // Leading with the tool makes a harness that reads its description peek at oper8's theme before a project edit.
    themeRouting
      ? `Asked by name to change what oper8's own sidebar thread rows show: \`oper8_theme_set\` does that too`
      : `\`oper8_theme_set\` also arranges oper8's own sidebar thread rows. Asked by name to change what they show: use it`
  }, never settings.json, and oper8's source only when asked to edit it. Any other sidebar is the project's: edit its files.
- oper8 tools may load late. Try the name once before calling it absent.`,
  `### Visuals and preview

- Answer data with a trend or comparison with a chart and show any visual asked for here: pass an HTML file or inline HTML to \`html_preview\`, then \`html_render\`. A screenshot file or text reply doesn't show it. Never start a server for it. Local images: absolute paths, unresized. Page tools write only on user request. Never use them to show results. An image to post, send or use elsewhere: a \`.png\` file path, never \`html_render\`.
- Never use \`preview_*\` unasked to verify or show your own edit. Use them when the current request asks for browser work, including recording edits, or names a page or tab. Don't repeat preview calls from an earlier turn. Public pages: web fetch or search unless browser work was asked; then preview tools only, no web fetch. Close a tab you opened before you reply, unless the user asked for it or uses it.`,
  ...o8Sections(),
];

export const oper8OrchestrationInstructions = (options: Oper8OrchestrationOptions = {}) => `

${oper8OrchestrationSections(true, options).join("\n\n")}
`;

export const OPER8_CODE_ORCHESTRATION_INSTRUCTIONS = oper8OrchestrationInstructions();

export const OPER8_CODE_BROWSER_TOOL_INSTRUCTIONS = `

## oper8 browser

When browser work was asked, \`preview_*\` is the browser you share with the user: \`preview_status\` first, then \`preview_open\` if no tab can be automated. Prefer snapshot locators over coordinates. Switch browsers only if the tools are absent or \`preview_open\` says unsupported, the user asks, or two preview calls fail on one step. Then quote the error and switch.
`;

const OPER8_CODE_DEVICE_TOOLS = ["device_list", "device_open", "device_screenshot", "device_close"];

const deviceToolInstructions = (loadTools: string) => `## oper8 devices

For an iOS Simulator or Android Emulator (local or SSH host like a remote Mac), use device tools so the user can watch in the Device panel.${loadTools}
1. Call \`device_list\` unless you have \`hostId\` and \`deviceId\`.
2. Call \`device_open\` with both; it returns a bound \`agent-device\` command (call again if lost). Run it for every app launch/relaunch, deep link, tap, text entry, alert, setting, screenshot and recording; snapshots, screenshots and input need \`open <app>\` first (\`help <command>\` lists options).
3. Call \`device_screenshot\` to look at the screen.

Never do those with \`xcrun simctl\`, \`idb\`, \`adb\`, ssh, or scripts that wrap them. ssh, simctl and adb stay fine for builds, installs, code sync, Metro, port forwards, logs, project test runners, and what agent-device cannot do (e.g. \`simctl addmedia\`, \`simctl keychain add-root-cert\`). These rules override memory notes, docs and delegated tasks that say otherwise; drive a device another way (ssh, simctl, a project script), skip these tools or close another session only when the user explicitly asks, and then do it. A recipe in a task you were delegated is not that ask. On rejected or stale selectors/inputs, recheck and try another bound approach without asking; if two delivered inputs have no effect, report it and move on to other checks. On other failures, quote the error and try its advice once, never reusing or closing another session unless the user explicitly asked; if it still fails, report and stop unless they explicitly asked for another route. If the platform you need is unavailable, say so. When you delegate device work, pass the \`hostId\` and \`deviceId\` and tell the child to use \`device_open\`; never write ssh or simctl steps for the device into its task.`;

/** Device guidance for sessions holding the `device` capability, from top-level threads to delegated children. */
export const OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS = deviceToolInstructions("");

/** Claude Code defers MCP tools behind ToolSearch, so Claude's copy says how to load them. */
export const OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH = deviceToolInstructions(
  ` Load them with ToolSearch \`select:${OPER8_CODE_DEVICE_TOOLS.map((tool) => `mcp__oper8-app__${tool}`).join(",")}\`.`,
);

const OPER8_CODE_ACP_DEFERRED_PROXY_INSTRUCTIONS =
  "Deferred oper8 tools: only core orchestration tools, `tool_search`, and `tool_call` are declared directly. For any oper8 tool not declared directly (including `delegate_task` if omitted, or optional tools like `preview_*`, `device_*`, `html_preview`, `html_render`, `oper8_thread_*`, `oper8_project_*`, `oper8_worktree_*`, pull requests, `schedule_task`, `request_secret`, etc.), call `tool_search` to get its schema and `tool_call({ name, arguments })` to run it.";

// ACP only: some ACP agents accept the injected MCP server but never expose
// its tools, so they need the terminal transport other harnesses never use.
const OPER8_CODE_ACP_MCP_FALLBACK_INSTRUCTIONS = `ACP fallback: if the oper8 tools are absent and \`OPER8_ACP_MCP_NODE\` is present, call them through the terminal: \`ELECTRON_RUN_AS_NODE=1 "$OPER8_ACP_MCP_NODE" \${OPER8_ACP_MCP_ENTRYPOINT:+"$OPER8_ACP_MCP_ENTRYPOINT"} acp-mcp-call orchestrator_capabilities '{}'\` (\`OPER8_ACP_MCP_ENTRYPOINT\` is unset for a standalone executable). Delegate with \`acp-mcp-call delegate_task '{"task":"...","target":{"providerInstanceId":"...","model":"..."},"mode":"async","clientRequestId":"..."}'\`. On Windows, run \`OPER8_ACP_MCP_CALL\` instead and pipe the JSON to stdin, as in PowerShell \`'{}' | & $env:OPER8_ACP_MCP_CALL orchestrator_capabilities -\`, writing non-ASCII characters as \`\\uXXXX\` escapes.`;

const OPER8_CODE_ACP_DEFAULT_MODE_INSTRUCTIONS = `## oper8 interaction mode: Default

Prefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until oper8 supplies a different interaction-mode instruction.`;

const OPER8_CODE_ACP_PLAN_MODE_INSTRUCTIONS = `## oper8 interaction mode: Plan

Investigate with read-only actions and do not edit files or otherwise execute the implementation. Resolve discoverable facts before asking questions. When the requirements are decision complete, return a concrete implementation plan and do not start implementing it. Treat this mode as active until oper8 supplies a different interaction-mode instruction.`;

export interface Oper8AcpInstructionState {
  readonly interactionMode: ProviderInteractionMode;
  readonly hasOper8Mcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly toolExposure?: McpToolExposureMode | undefined;
}

export function oper8AcpInstructions(state: Oper8AcpInstructionState): string {
  return [
    state.interactionMode === "plan"
      ? OPER8_CODE_ACP_PLAN_MODE_INSTRUCTIONS
      : OPER8_CODE_ACP_DEFAULT_MODE_INSTRUCTIONS,
    ...(state.hasOper8Mcp
      ? [
          ...(state.hasBrowserTools ? [OPER8_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()] : []),
          ...(state.hasDeviceTools ? [OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS] : []),
          OPER8_CODE_ORCHESTRATION_INSTRUCTIONS.trim(),
          ...(state.toolExposure === "deferred-proxy"
            ? [OPER8_CODE_ACP_DEFERRED_PROXY_INSTRUCTIONS]
            : []),
          OPER8_CODE_ACP_MCP_FALLBACK_INSTRUCTIONS,
        ]
      : []),
  ].join("\n\n");
}

const OPER8_REQUEST_OPEN = "<user_request>\n";
const OPER8_REQUEST_CLOSE = "\n</user_request>\n\n<oper8_app_instructions>\n";
const OPER8_INSTRUCTIONS_CLOSE = "\n</oper8_app_instructions>";

/**
 * Ends the guidance with its digest. Replay can then tell oper8's block from one a user pasted and
 * edited, also after an update changes the guidance.
 */
const signed = (guidance: string) =>
  `${guidance}\n\n[oper8 ${NodeCrypto.createHash("sha256").update(guidance).digest("hex").slice(0, 16)}]`;

/**
 * ACP lacks system/developer fields; inject context on first prompt and tool/mode changes.
 * The request goes first: Antigravity's compaction keeps only the start of each user message.
 */
export function oper8AcpPromptWithInstructions(input: {
  readonly prompt: string;
  readonly state: Oper8AcpInstructionState;
  readonly previousState?: Oper8AcpInstructionState;
}): string {
  if (
    input.previousState?.interactionMode === input.state.interactionMode &&
    input.previousState.hasOper8Mcp === input.state.hasOper8Mcp &&
    input.previousState.hasDeviceTools === input.state.hasDeviceTools &&
    input.previousState.hasBrowserTools === input.state.hasBrowserTools &&
    input.previousState.toolExposure === input.state.toolExposure
  ) {
    return input.prompt;
  }
  return `${OPER8_REQUEST_OPEN}${input.prompt}${OPER8_REQUEST_CLOSE}${signed(oper8AcpInstructions(input.state))}${OPER8_INSTRUCTIONS_CLOSE}`;
}

const OPER8_PROMPT_START = /^<(?:user_request|oper8_app(?:_orchestration)?_instructions)>/;
// Instructions-first: Cursor's envelope, and ACP conversations from before the request went first.
const OPER8_PROMPT_INSTRUCTIONS_ENVELOPE =
  /^<oper8_app(?:_orchestration)?_instructions>[\s\S]*?<\/oper8_app(?:_orchestration)?_instructions>\s*<user_request>(?:\r?\n([\s\S]*)\r?\n|([\s\S]*))<\/user_request>(?=\s*$|\s*<runtime_info>)/d;
const OPER8_RUNTIME_START = "<runtime_info>In case you're asked: you are running in oper8";
const FEEDBACK_LINES = Object.values(AGENT_FEEDBACK_INSTRUCTIONS).filter((line) => line !== "");

/** Skips an optional `open...close` section; indexOf keeps the scan linear. */
const skipSection = (text: string, open: string, close: string): string | null => {
  if (!text.startsWith(open)) return text;
  const end = text.indexOf(close, open.length);
  return end === -1 ? null : text.slice(end + close.length).trimStart();
};

/** Whether `text` is exactly a buildRuntimeInstructions block; a quoted one with more text after is not. */
function isOper8RuntimeBlock(text: string): boolean {
  if (!text.startsWith(OPER8_RUNTIME_START)) return false;
  const infoEnd = text.indexOf("</runtime_info>");
  if (infoEnd === -1 || /[\r\n]/.test(text.slice(0, infoEnd))) return false;
  const rest = skipSection(
    text.slice(infoEnd + "</runtime_info>".length).trimStart(),
    "<pull_request_linking>",
    "</pull_request_linking>",
  );
  if (rest === null) return false;
  const feedback = FEEDBACK_LINES.find((line) => rest.startsWith(line)) ?? "";
  return (
    skipSection(
      rest.slice(feedback.length).trimStart(),
      "<workspace_folders>",
      "</workspace_folders>",
    ) === ""
  );
}

/** The request in oper8's request-first envelope; the last close wins because a request can quote an envelope. */
function requestFirstRange(text: string): readonly [start: number, end: number] | undefined {
  if (!text.startsWith(OPER8_REQUEST_OPEN)) return undefined;
  const end = text.lastIndexOf(OPER8_REQUEST_CLOSE);
  if (end < OPER8_REQUEST_OPEN.length) return undefined;
  const block = text.slice(end + OPER8_REQUEST_CLOSE.length);
  const blockEnd = block.indexOf(OPER8_INSTRUCTIONS_CLOSE);
  if (blockEnd === -1) return undefined;
  const guidanceEnd = block.lastIndexOf("\n\n[oper8 ", blockEnd);
  if (guidanceEnd === -1 || block.slice(0, blockEnd) !== signed(block.slice(0, guidanceEnd))) {
    return undefined;
  }
  const rest = block.slice(blockEnd + OPER8_INSTRUCTIONS_CLOSE.length).trimStart();
  return rest === "" || isOper8RuntimeBlock(rest) ? [OPER8_REQUEST_OPEN.length, end] : undefined;
}

/** The display cut can split the envelope or a trailing runtime block. */
export function mayContainOper8PromptInstructions(text: string): boolean {
  return OPER8_PROMPT_START.test(text) || text.includes(OPER8_RUNTIME_START);
}

/** Where the user's own text sits in an echoed or replayed prompt; all of `text` when oper8 added nothing. */
export function oper8UserTextRange(text: string): readonly [start: number, end: number] {
  const requestFirst = requestFirstRange(text);
  if (requestFirst !== undefined) return requestFirst;
  const instructionsFirst = OPER8_PROMPT_INSTRUCTIONS_ENVELOPE.exec(text)?.indices;
  const instructionsFirstRequest = instructionsFirst?.[1] ?? instructionsFirst?.[2];
  if (instructionsFirstRequest !== undefined) return instructionsFirstRequest;
  // ACP can append changed runtime instructions to a plain follow-up without a separator.
  const start = text.lastIndexOf(OPER8_RUNTIME_START);
  if (start === -1 || !isOper8RuntimeBlock(text.slice(start))) return [0, text.length];
  return [0, text.slice(0, start).replace(/(?:^\s+|\r?\n)$/, "").length];
}

/** Unwraps oper8's prompt envelope and drops its runtime block when a provider echoes or replays a user prompt. */
export function stripOper8PromptInstructions(text: string): string {
  return text.slice(...oper8UserTextRange(text));
}

const orchestrationInstructions = (hasDeviceTools: boolean, hasBrowserTools: boolean) =>
  OPER8_CODE_ORCHESTRATION_INSTRUCTIONS +
  (hasBrowserTools ? `\n${OPER8_CODE_BROWSER_TOOL_INSTRUCTIONS.trim()}\n` : "") +
  (hasDeviceTools ? `\n${OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS}\n` : "");

function prependOper8OrchestrationInstructions(prompt: string, instructions: string): string {
  return `<oper8_app_orchestration_instructions>${instructions.trim()}</oper8_app_orchestration_instructions>\n\n<user_request>\n${prompt}\n</user_request>`;
}

/** For providers whose instructions ride on the prompt, so a compacted conversation loses them. */
export function oper8OrchestrationPrompt(input: {
  readonly prompt: string;
  readonly hasOper8Mcp: boolean;
  readonly hasDeviceTools: boolean;
  readonly hasBrowserTools: boolean;
  readonly orchestrationDelivered: boolean;
  readonly deviceInstructionsDelivered: boolean;
  readonly browserInstructionsDelivered: boolean;
  /** Guidance for this provider's own tools, sent until `providerInstructionsDelivered`. */
  readonly providerInstructions?: string;
  readonly providerInstructionsDelivered?: boolean;
}): string {
  if (!input.hasOper8Mcp) return input.prompt;
  const instructions = [
    ...(input.orchestrationDelivered
      ? [
          input.hasBrowserTools && !input.browserInstructionsDelivered
            ? OPER8_CODE_BROWSER_TOOL_INSTRUCTIONS
            : undefined,
          input.hasDeviceTools && !input.deviceInstructionsDelivered
            ? OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS
            : undefined,
        ]
      : [orchestrationInstructions(input.hasDeviceTools, input.hasBrowserTools)]),
    input.providerInstructionsDelivered === true ? undefined : input.providerInstructions,
  ].flatMap((part) => (part === undefined ? [] : [part.trim()]));
  return instructions.length === 0
    ? input.prompt
    : prependOper8OrchestrationInstructions(input.prompt, instructions.join("\n\n"));
}

export function oper8OrchestrationSystemPrompt(
  hasOper8Mcp: boolean,
  hasDeviceTools: boolean,
  hasBrowserTools: boolean,
): string | undefined {
  return hasOper8Mcp ? orchestrationInstructions(hasDeviceTools, hasBrowserTools) : undefined;
}
