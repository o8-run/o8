export type Oper8McpToolLogo = "oper8-app";

export interface Oper8McpToolPresentation {
  readonly displayName: string;
  readonly logo: Oper8McpToolLogo;
}

export type Oper8McpToolSummaryAction =
  | "capabilities"
  | "delegate"
  | "task-status"
  | "task-cancel"
  | "schedule-run"
  | "schedule-create"
  | "schedule-list"
  | "schedule-update"
  | "schedule-delete"
  | "thread-create"
  | "thread-list"
  | "thread-read"
  | "thread-send"
  | "thread-wait"
  | "thread-interrupt"
  | "workflow-stop"
  | "background-wait"
  | "thread-configuration"
  | "thread-configure"
  | "thread-fork"
  | "thread-merge"
  | "thread-search"
  | "thread-transfers"
  | "thread-organize"
  | "thread-update"
  | "queue-list"
  | "queue-read"
  | "queue-edit"
  | "queue-cancel"
  | "queue-reorder"
  | "queue-steer"
  | "question-list"
  | "question-read"
  | "question-respond"
  | "secret-request"
  | "worktree-handoff"
  | "worktree-list"
  | "worktree-status"
  | "project-list"
  | "project-read"
  | "project-create"
  | "project-update"
  | "project-delete"
  | "project-clone"
  | "environment-read"
  | "environment-links"
  | "environment-link"
  | "environment-unlink"
  | "environment-update"
  | "theme-read"
  | "theme-set"
  | "canvas"
  | "widget-set"
  | "widget-list"
  | "widget-delete"
  | "mcp-server-list"
  | "mcp-server-update"
  | "mcp-server-remove"
  | "attachment-prepare"
  | "attachment-discard"
  | "attachment-send"
  | "link-pr"
  | "unlink-pr"
  | "list-prs"
  | "watch-pr"
  | "unwatch-pr"
  | "write-pr-guides"
  | "read-pr-guide"
  | "list-issues"
  | "read-issue"
  | "create-issue"
  | "comment-issue"
  | "set-issue-state"
  | "link-issue"
  | "unlink-issue"
  | "list-thread-issues"
  | "read-pr"
  | "list-repo-prs"
  | "search-repo-prs"
  | "create-pr"
  | "update-pr"
  | "respond-pr"
  | "merge-pr"
  | "review-pr"
  | "ci-logs"
  | "ci-rerun"
  | "browser"
  | "device"
  | "html-preview"
  | "html-render"
  | "send-to-user"
  | "feedback"
  | "tool-search";

export interface Oper8McpToolDefinition {
  readonly displayName: string;
  readonly labels: readonly [action: string, running: string, completed: string, detail: string];
  readonly icon: "oper8-app" | "browser" | "device" | "pull-request";
  readonly summaryAction: Oper8McpToolSummaryAction;
  /** A line for several steps says these labels too; `summaryAction` only ranks the step in it. */
  readonly ownWords?: true;
}

function tool(
  labels: Oper8McpToolDefinition["labels"],
  summaryAction: Oper8McpToolSummaryAction,
  icon: Oper8McpToolDefinition["icon"] = "oper8-app",
  displayName = `${labels[0]} ${labels[3]}`,
): Oper8McpToolDefinition {
  return { displayName, labels, icon, summaryAction };
}

/** An oper8 tool: it does nothing oper8's summary actions have words for. */
function o8Tool(
  labels: Oper8McpToolDefinition["labels"],
  summaryAction: Oper8McpToolSummaryAction,
): Oper8McpToolDefinition {
  return { ...tool(labels, summaryAction), ownWords: true };
}

// Codex registers "oper8-app-direct" for oper8 tools kept out of Code Mode.
const OPER8_MCP_SERVER_ALIASES = new Set([
  "oper8-app",
  "oper8_app",
  "oper8",
  "oper8-app-direct",
  "oper8_app_direct",
]);

// `server: null` removes the server, so that call reads as a removal.
const MCP_SERVER_REMOVE = tool(
  ["Remove", "Removing", "Removed", "an MCP server"],
  "mcp-server-remove",
);

const PULL_REQUEST_SEARCH = tool(
  ["Search", "Searching", "Searched", "pull requests"],
  "search-repo-prs",
  "pull-request",
);

const OPER8_MCP_TOOL_DEFINITIONS = {
  link_pull_request: tool(
    ["Link", "Linking", "Linked", "a pull request"],
    "link-pr",
    "pull-request",
  ),
  link_pull_requests: tool(
    ["Link", "Linking", "Linked", "pull requests"],
    "link-pr",
    "pull-request",
  ),
  unlink_pull_request: tool(
    ["Unlink", "Unlinking", "Unlinked", "a pull request"],
    "unlink-pr",
    "pull-request",
  ),
  unlink_pull_requests: tool(
    ["Unlink", "Unlinking", "Unlinked", "pull requests by state"],
    "unlink-pr",
    "pull-request",
  ),
  list_thread_pull_requests: tool(
    ["Check", "Checking", "Checked", "linked pull requests"],
    "list-prs",
    "pull-request",
  ),
  watch_pull_request: tool(
    ["Watch", "Watching", "Watching", "a pull request"],
    "watch-pr",
    "pull-request",
  ),
  unwatch_pull_request: tool(
    ["Stop watching", "Unwatching", "Stopped watching", "a pull request"],
    "unwatch-pr",
    "pull-request",
  ),
  write_pull_request_guides: tool(
    ["Write", "Writing", "Started writing", "review guides"],
    "write-pr-guides",
    "pull-request",
  ),
  read_pull_request_guide: tool(
    ["Read", "Reading", "Read", "a review guide"],
    "read-pr-guide",
    "pull-request",
  ),
  list_issues: tool(["List", "Listing", "Listed", "issues"], "list-issues"),
  read_issue: tool(["Read", "Reading", "Read", "an issue"], "read-issue"),
  create_issue: tool(["File", "Filing", "Filed", "an issue"], "create-issue"),
  comment_on_issue: tool(
    ["Comment on", "Commenting on", "Commented on", "an issue"],
    "comment-issue",
  ),
  set_issue_state: tool(["Change", "Changing", "Changed", "an issue's state"], "set-issue-state"),
  link_issue: tool(["Link", "Linking", "Linked", "an issue"], "link-issue"),
  unlink_issue: tool(["Unlink", "Unlinking", "Unlinked", "an issue"], "unlink-issue"),
  list_thread_issues: tool(["Check", "Checking", "Checked", "linked issues"], "list-thread-issues"),
  pull_request_read: tool(["Read", "Reading", "Read", "a pull request"], "read-pr", "pull-request"),
  pull_request_list: tool(
    ["List", "Listing", "Listed", "pull requests"],
    "list-repo-prs",
    "pull-request",
  ),
  pull_request_create: tool(
    ["Open", "Opening", "Opened", "a pull request"],
    "create-pr",
    "pull-request",
  ),
  pull_request_update: tool(
    ["Update", "Updating", "Updated", "a pull request"],
    "update-pr",
    "pull-request",
  ),
  pull_request_respond: tool(
    ["Respond", "Responding", "Responded", "on a pull request"],
    "respond-pr",
    "pull-request",
  ),
  pull_request_review: tool(
    ["Review", "Reviewing", "Reviewed", "a pull request"],
    "review-pr",
    "pull-request",
  ),
  ci_logs: tool(["Read", "Reading", "Read", "CI logs"], "ci-logs", "pull-request"),
  ci_rerun: tool(["Re-run", "Re-running", "Re-ran", "CI"], "ci-rerun", "pull-request"),
  pull_request_merge: tool(
    ["Merge", "Merging", "Merged", "a pull request"],
    "merge-pr",
    "pull-request",
  ),
  orchestrator_capabilities: tool(
    ["Get", "Getting", "Got", "orchestration capabilities"],
    "capabilities",
  ),
  delegate_task: tool(["Delegate", "Delegating", "Delegated", "a child task"], "delegate"),
  task_status: tool(["Get", "Getting", "Got", "delegated task status"], "task-status"),
  task_cancel: tool(
    ["Cancel", "Canceling", "Requested cancellation of", "a delegated task"],
    "task-cancel",
  ),
  schedule_task: tool(["Schedule", "Scheduling", "Scheduled", "a task"], "schedule-create"),
  list_scheduled_tasks: tool(["List", "Listing", "Listed", "scheduled tasks"], "schedule-list"),
  update_scheduled_task: tool(
    ["Update", "Updating", "Updated", "a scheduled task"],
    "schedule-update",
  ),
  delete_scheduled_task: tool(
    ["Delete", "Deleting", "Requested deletion of", "a scheduled task"],
    "schedule-delete",
  ),
  request_secret: tool(["Ask for", "Asking for", "Asked for", "a secret"], "secret-request"),
  create_threads: tool(["Create", "Creating", "Created", "oper8 threads"], "thread-create"),
  oper8_thread_start: tool(["Start", "Starting", "Started", "an oper8 thread"], "thread-create"),
  oper8_thread_list: tool(["List", "Listing", "Listed", "oper8 threads"], "thread-list"),
  oper8_thread_read: tool(["Read", "Reading", "Read", "an oper8 thread"], "thread-read"),
  oper8_thread_send: tool(["Send", "Sending", "Sent", "to an oper8 thread"], "thread-send"),
  oper8_thread_wait: tool(["Wait", "Waiting", "Waited", "for an oper8 thread"], "thread-wait"),
  oper8_workflow_stop: tool(
    ["Stop", "Stopping", "Requested a stop for", "a workflow"],
    "workflow-stop",
  ),
  oper8_background_wait: tool(
    ["Update", "Updating", "Updated", "background waits"],
    "background-wait",
  ),
  oper8_thread_interrupt: tool(
    ["Interrupt", "Interrupting", "Requested an interrupt of", "an oper8 thread"],
    "thread-interrupt",
  ),
  oper8_thread_force_stop: tool(
    ["Interrupt", "Interrupting", "Requested an interrupt of", "an oper8 thread"],
    "thread-interrupt",
  ),
  oper8_worktree_handoff: tool(
    ["Hand off", "Handing off", "Handed off", "thread to a git worktree"],
    "worktree-handoff",
  ),
  oper8_worktree_status: tool(
    ["Get", "Getting", "Got", "thread worktree status"],
    "worktree-status",
  ),
  preview_status: tool(["Get", "Getting", "Got", "preview browser status"], "browser", "browser"),
  preview_open: tool(
    ["Open", "Opening", "Opened", "a page in the preview browser"],
    "browser",
    "browser",
  ),
  preview_navigate: tool(
    ["Navigate", "Navigating", "Navigated", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_dialog: tool(
    ["Respond", "Responding", "Responded", "to a preview browser dialog"],
    "browser",
    "browser",
  ),
  preview_snapshot: tool(
    ["Take a snapshot of", "Taking a snapshot of", "Took a snapshot of", "the preview page"],
    "browser",
    "browser",
    "Snapshot the preview page",
  ),
  preview_act: tool(["Use", "Using", "Used", "the preview browser"], "browser", "browser"),
  preview_click: tool(
    ["Click", "Clicking", "Clicked", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_press: tool(
    ["Press", "Pressing", "Pressed", "a key in the preview browser"],
    "browser",
    "browser",
  ),
  preview_type: tool(["Type", "Typing", "Typed", "in the preview browser"], "browser", "browser"),
  preview_hover: tool(
    ["Hover", "Hovering", "Hovered", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_select: tool(
    ["Choose", "Choosing", "Chose", "an option in the preview browser"],
    "browser",
    "browser",
  ),
  preview_drag: tool(
    ["Drag", "Dragging", "Dragged", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_upload: tool(
    ["Upload", "Uploading", "Uploaded", "files to the preview browser"],
    "browser",
    "browser",
  ),
  preview_scroll: tool(
    ["Scroll", "Scrolling", "Scrolled", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_resize: tool(
    ["Resize", "Resizing", "Resized", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_evaluate: tool(
    ["Evaluate", "Evaluating", "Evaluated", "script in the preview browser"],
    "browser",
    "browser",
  ),
  preview_wait_for: tool(
    ["Wait", "Waiting", "Waited", "for the preview page"],
    "browser",
    "browser",
  ),
  preview_set_appearance: tool(
    ["Set", "Setting", "Set", "preview browser appearance"],
    "browser",
    "browser",
  ),
  preview_recording_start: tool(
    ["Start", "Starting", "Started", "recording the preview browser"],
    "browser",
    "browser",
  ),
  preview_recording_stop: tool(
    ["Stop", "Stopping", "Stopped", "recording the preview browser"],
    "browser",
    "browser",
  ),
  device_list: tool(["List", "Listing", "Listed", "simulators and emulators"], "device", "device"),
  device_open: tool(
    ["Open", "Opening", "Opened", "a device in the Device panel"],
    "device",
    "device",
  ),
  device_screenshot: tool(
    ["Take a screenshot of", "Taking a screenshot of", "Took a screenshot of", "the device"],
    "device",
    "device",
  ),
  device_close: tool(["Close", "Closing", "Closed", "a device"], "device", "device"),
  run_scheduled_task_now: tool(
    ["Run", "Running", "Requested a run of", "a scheduled task"],
    "schedule-run",
  ),
  oper8_queue: tool(["Manage", "Managing", "Managed", "queued messages"], "queue-edit"),
  oper8_pending_request: tool(
    ["Handle", "Handling", "Handled", "pending questions"],
    "question-respond",
  ),
  oper8_workflow: tool(["Use", "Using", "Used", "workflow runs"], "thread-send"),
  oper8_submit_output: tool(["Submit", "Submitting", "Submitted", "the result"], "thread-send"),
  oper8_queue_list: tool(["List", "Listing", "Listed", "queued messages"], "queue-list"),
  oper8_queue_read: tool(["Read", "Reading", "Read", "a queued message"], "queue-read"),
  oper8_queue_edit: tool(["Edit", "Editing", "Edited", "a queued message"], "queue-edit"),
  oper8_queue_cancel: tool(
    ["Cancel", "Canceling", "Requested cancellation of", "a queued run"],
    "queue-cancel",
  ),
  oper8_queue_reorder: tool(
    ["Reorder", "Reordering", "Reordered", "a queued run"],
    "queue-reorder",
  ),
  oper8_queue_promote_to_steer: tool(
    ["Steer with", "Steering with", "Requested steering with", "a queued message"],
    "queue-steer",
  ),
  oper8_pending_request_list: tool(
    ["List", "Listing", "Listed", "pending questions"],
    "question-list",
  ),
  oper8_pending_request_read: tool(
    ["Read", "Reading", "Read", "pending questions"],
    "question-read",
  ),
  oper8_pending_request_respond: tool(
    ["Answer", "Answering", "Answered", "pending questions"],
    "question-respond",
  ),
  oper8_thread_configuration: tool(
    ["Read", "Reading", "Read", "thread configuration"],
    "thread-configuration",
  ),
  oper8_thread_configure: tool(
    ["Use", "Using", "Used", "thread model settings"],
    "thread-configure",
  ),
  oper8_thread_transfer: tool(["Use", "Using", "Used", "thread transfers"], "thread-fork"),
  oper8_thread_fork: tool(["Fork", "Forking", "Requested a fork of", "this thread"], "thread-fork"),
  oper8_thread_merge_back: tool(
    ["Merge", "Merging", "Requested a merge of", "thread context"],
    "thread-merge",
  ),
  oper8_thread_search: tool(["Search", "Searching", "Searched", "thread content"], "thread-search"),
  oper8_thread_transfers: tool(["Read", "Reading", "Read", "thread transfers"], "thread-transfers"),
  oper8_thread_organize: tool(
    ["Organize", "Organizing", "Organized", "a thread"],
    "thread-organize",
  ),
  oper8_thread_group: tool(["Organize", "Organizing", "Organized", "a thread"], "thread-organize"),
  oper8_thread_update: tool(
    ["Update", "Updating", "Updated", "oper8 thread metadata"],
    "thread-update",
  ),
  oper8_worktree_list: tool(["List", "Listing", "Listed", "workspace branches"], "worktree-list"),
  oper8_preview_list: tool(["List", "Listing", "Listed", "preview tabs"], "browser", "browser"),
  oper8_preview_close: tool(["Close", "Closing", "Closed", "a preview tab"], "browser", "browser"),
  oper8_environment_read: tool(
    ["Read", "Reading", "Read", "environment preferences"],
    "environment-read",
  ),
  oper8_thread_handoff: tool(
    ["Ask", "Asking", "Asked", "to move this thread to another environment"],
    "thread-update",
  ),
  oper8_environment_links: tool(
    ["List", "Listing", "Listed", "linked environments"],
    "environment-links",
  ),
  oper8_environment_link: tool(
    ["Ask to link", "Asking to link", "Asked to link", "an environment"],
    "environment-link",
  ),
  oper8_environment_unlink: tool(
    ["Forget", "Forgetting", "Forgot", "a linked environment"],
    "environment-unlink",
  ),
  oper8_environment_preferences_update: tool(
    ["Update", "Updating", "Updated", "environment preferences"],
    "environment-update",
  ),
  o8_ask: o8Tool(["Check", "Checking", "Checked", "what needs your yes"], "question-respond"),
  o8_ask_fable: o8Tool(["Ask", "Asking", "Asked", "Fable"], "question-respond"),
  o8_ask_report: o8Tool(["Report", "Reporting", "Reported", "on an ask"], "question-respond"),
  o8_brief: o8Tool(["Write", "Writing", "Wrote", "the brief"], "environment-update"),
  o8_brief_carry_on: o8Tool(
    ["Carry on", "Carrying on", "Carried on", "in a fresh chat"],
    "thread-update",
  ),
  o8_choices: o8Tool(["List", "Listing", "Listed", "the choices made for you"], "question-respond"),
  o8_movie_pictures: o8Tool(["Look", "Looking", "Looked", "at the movie"], "html-preview"),
  o8_canvas: tool(["Arrange", "Arranging", "Arranged", "the canvas"], "canvas"),
  o8_bot_create: o8Tool(["Make", "Making", "Made", "a bot"], "environment-update"),
  o8_bot_update: o8Tool(["Change", "Changing", "Changed", "a bot"], "environment-update"),
  o8_bot_assign: o8Tool(["Give", "Giving", "Gave", "a bot a job"], "environment-update"),
  o8_bot_memory: o8Tool(["Read", "Reading", "Read", "its memory"], "theme-read"),
  o8_bot_remember: o8Tool(
    ["Save", "Saving", "Saved", "something to its memory"],
    "environment-update",
  ),
  o8_bot_forget: o8Tool(
    ["Delete", "Deleting", "Deleted", "something from its memory"],
    "environment-update",
  ),
  o8_bot_history_search: o8Tool(
    ["Search", "Searching", "Searched", "its earlier messages"],
    "theme-read",
  ),
  o8_computer_status: o8Tool(["Check", "Checking", "Checked", "computer use"], "theme-read"),
  o8_computer_list_apps: o8Tool(["List", "Listing", "Listed", "the open apps"], "theme-read"),
  o8_computer_get_app_state: o8Tool(["Look", "Looking", "Looked", "at an app"], "theme-read"),
  o8_computer_click: o8Tool(["Click", "Clicking", "Clicked", "in an app"], "environment-update"),
  o8_computer_type: o8Tool(["Type", "Typing", "Typed", "in an app"], "environment-update"),
  o8_customer_reports: o8Tool(["Read", "Reading", "Read", "customer reports"], "theme-read"),
  o8_hold_job: o8Tool(
    ["Hold", "Holding", "Held", "a job until the plan has room"],
    "schedule-create",
  ),
  o8_line_read: o8Tool(["Read", "Reading", "Read", "the line of jobs"], "theme-read"),
  o8_line_add: o8Tool(["Add", "Adding", "Added", "jobs to the line"], "environment-update"),
  o8_line_change: o8Tool(
    ["Change", "Changing", "Changed", "a job in the line"],
    "environment-update",
  ),
  o8_line_remove: o8Tool(
    ["Remove", "Removing", "Removed", "a job from the line"],
    "environment-update",
  ),
  o8_status: o8Tool(["Read", "Reading", "Read", "oper8 status"], "theme-read"),
  o8_thread_move: o8Tool(["Move", "Moving", "Moved", "a thread to a project"], "thread-update"),
  o8_feature_list: o8Tool(["Read", "Reading", "Read", "the feature checklist"], "theme-read"),
  o8_feature_add: o8Tool(["Add", "Adding", "Added", "a feature"], "environment-update"),
  o8_feature_verify: o8Tool(["Verify", "Verifying", "Verified", "a feature"], "environment-update"),
  o8_problem_list: o8Tool(["Read", "Reading", "Read", "recurring problems"], "theme-read"),
  o8_problem_record: o8Tool(["Record", "Recording", "Recorded", "a problem"], "environment-update"),
  o8_problem_update: o8Tool(["Update", "Updating", "Updated", "a problem"], "environment-update"),
  o8_harness_status: o8Tool(["Read", "Reading", "Read", "harness lift"], "theme-read"),
  o8_harness_measure: o8Tool(
    ["Record", "Recording", "Recorded", "a benchmark"],
    "environment-update",
  ),
  o8_harness_transition: o8Tool(
    ["Move", "Moving", "Moved", "a harness component"],
    "environment-update",
  ),
  oper8_theme_read: tool(["Read", "Reading", "Read", "themes"], "theme-read"),
  oper8_theme_set: tool(["Set", "Setting", "Set", "the theme"], "theme-set"),
  oper8_widget_set: tool(["Set", "Setting", "Set", "a Home Screen widget"], "widget-set"),
  oper8_widget_list: tool(["List", "Listing", "Listed", "Home Screen widgets"], "widget-list"),
  oper8_widget_delete: tool(
    ["Delete", "Deleting", "Deleted", "a Home Screen widget"],
    "widget-delete",
  ),
  oper8_mcp_servers_read: tool(["List", "Listing", "Listed", "MCP servers"], "mcp-server-list"),
  oper8_mcp_server_update: tool(
    ["Set up", "Setting up", "Set up", "an MCP server"],
    "mcp-server-update",
  ),
  oper8_thread_launch: tool(
    ["Launch", "Launching", "Launched", "a project thread"],
    "thread-create",
  ),
  oper8_thread_import: tool(
    ["Import", "Importing", "Imported", "a thread from another environment"],
    "thread-create",
  ),
  oper8_project_list: tool(["List", "Listing", "Listed", "projects"], "project-list"),
  oper8_project_read: tool(["Read", "Reading", "Read", "a project"], "project-read"),
  oper8_project_create: tool(
    ["Register", "Registering", "Registered", "a project"],
    "project-create",
  ),
  oper8_project_update: tool(["Update", "Updating", "Updated", "a project"], "project-update"),
  oper8_project_delete: tool(["Delete", "Deleting", "Deleted", "a project"], "project-delete"),
  oper8_project_clone: tool(["Clone", "Cloning", "Cloned", "a repository"], "project-clone"),
  oper8_attachment_prepare_upload: tool(
    ["Prepare", "Preparing", "Prepared", "an attachment upload"],
    "attachment-prepare",
  ),
  oper8_attachment_discard: tool(
    ["Discard", "Discarding", "Discarded", "a pending attachment"],
    "attachment-discard",
  ),
  oper8_thread_send_attachments: tool(
    ["Send", "Sending", "Sent", "attachments"],
    "attachment-send",
  ),
  html_preview: tool(["Preview", "Previewing", "Previewed", "an HTML page"], "html-preview"),
  html_render: tool(["Render", "Rendering", "Rendered", "an HTML page"], "html-render"),
  send_to_user: tool(["Send", "Sending", "Sent", "a message"], "send-to-user"),
  oper8_feedback: tool(["Write", "Writing", "Wrote", "oper8 feedback"], "feedback"),
  tool_search: tool(["Search", "Searching", "Searched", "oper8 tools"], "tool-search"),
} satisfies Record<string, Oper8McpToolDefinition>;

/** Every oper8 MCP tool with row and summary copy; the server type-checks its toolkits against it. */
export type Oper8McpToolId = keyof typeof OPER8_MCP_TOOL_DEFINITIONS;

const OPER8_MCP_TOOLS: Readonly<Record<string, Oper8McpToolDefinition>> =
  OPER8_MCP_TOOL_DEFINITIONS;

export const OPER8_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(OPER8_MCP_TOOLS));

function normalizeOper8McpToolLabel(value: string): string {
  return value.replace(/\s+(?:complete|completed)\s*$/i, "").trim();
}

// Timelines resolve every work row's tool name on each update; names repeat across updates.
// ACP titles can carry whole commands, so long labels are parsed but not kept.
const toolNameCache = new Map<string, string | null>();
const TOOL_NAME_CACHE_LIMIT = 10_000;
const TOOL_NAME_CACHE_MAX_KEY_LENGTH = 256;

function resolveOper8McpToolName(value: string): string | null {
  if (value.length > TOOL_NAME_CACHE_MAX_KEY_LENGTH) return parseOper8McpToolName(value);
  const cached = toolNameCache.get(value);
  if (cached !== undefined) return cached;
  const name = parseOper8McpToolName(value);
  if (toolNameCache.size >= TOOL_NAME_CACHE_LIMIT) toolNameCache.clear();
  toolNameCache.set(value, name);
  return name;
}

// ACP tool prefixes vary; match loosely but require a known display-name entry.
function parseOper8McpToolName(value: string): string | null {
  const label = normalizeOper8McpToolLabel(value);
  const mcpMatch = /^mcp__(?<server>.+?)__(?<tool>.+)$/i.exec(label);
  if (mcpMatch?.groups) {
    const { server, tool } = mcpMatch.groups;
    return server !== undefined &&
      tool !== undefined &&
      OPER8_MCP_SERVER_ALIASES.has(server.toLowerCase())
      ? tool
      : null;
  }

  const namespaceMatch =
    /^(?<server>oper8[-_]app[-_]direct|oper8-app|oper8_app|oper8)(?:[.:/]|\s*·\s*)(?<tool>.+)$/i.exec(
      label,
    );
  if (namespaceMatch?.groups) {
    return namespaceMatch.groups.tool ?? null;
  }

  const prefixed = /^(?:oper8 |(?:mcp[-_]{1,2})?oper8[-_ ]?app(?:__|[-_.:/ ]))(?<tool>.+)$/i.exec(
    label,
  );
  const candidate = prefixed?.groups?.tool ?? label;
  if (Object.hasOwn(OPER8_MCP_TOOLS, candidate)) return candidate;
  // OpenCode 2 thread prefixes can contain underscores; choose the longest known tool-name suffix.
  if (!/^oper8-app-/i.test(label)) return null;
  let longest: string | null = null;
  for (const tool of Object.keys(OPER8_MCP_TOOLS)) {
    if (label.endsWith(`_${tool}`) && tool.length > (longest?.length ?? 0)) longest = tool;
  }
  return longest;
}

export function isOper8McpServerName(server: string): boolean {
  return OPER8_MCP_SERVER_ALIASES.has(server.toLowerCase());
}

export function resolveOper8McpToolId(toolName: string | null | undefined): string | null {
  const name = toolName == null ? null : resolveOper8McpToolName(toolName);
  return name !== null && Object.hasOwn(OPER8_MCP_TOOLS, name) ? name : null;
}

type SummaryInput = Readonly<Record<string, unknown>>;

const asSummaryInput = (input: unknown): SummaryInput | undefined =>
  typeof input === "object" && input !== null ? (input as SummaryInput) : undefined;

/** Action tools present each call as the single-purpose tool its action replaced. */
const ACTION_TOOLS: Readonly<Record<string, (action: string) => string | undefined>> = {
  preview_act: (action) => `preview_${action}`,
  oper8_queue: (action) => `oper8_queue_${action}`,
  oper8_pending_request: (action) => `oper8_pending_request_${action}`,
  oper8_thread_transfer: (action) =>
    ({
      fork: "oper8_thread_fork",
      merge_back: "oper8_thread_merge_back",
      status: "oper8_thread_transfers",
    })[action],
};

/** Pass the call's input so an action tool resolves to the labels and summary of its action. */
export function resolveOper8McpToolDefinition(
  toolName: string | null | undefined,
  input?: unknown,
): Oper8McpToolDefinition | null {
  const name = toolName == null ? null : resolveOper8McpToolName(toolName);
  if (name === null || !Object.hasOwn(OPER8_MCP_TOOLS, name)) return null;
  const fields = asSummaryInput(input);
  if (name === "pull_request_list") {
    const query = fields?.query ?? asSummaryInput(fields?.args)?.query;
    if (typeof query === "string" && query.trim() !== "") return PULL_REQUEST_SEARCH;
  }
  if (name === "oper8_mcp_server_update" && fields?.server === null) return MCP_SERVER_REMOVE;
  if (
    name === "oper8_thread_configure" &&
    fields &&
    (fields.modelSelection ?? asSummaryInput(fields.args)?.modelSelection) === undefined
  ) {
    return OPER8_MCP_TOOLS.oper8_thread_configuration!;
  }
  if (
    name === "schedule_task" &&
    (fields?.scheduledTaskId ?? asSummaryInput(fields?.args)?.scheduledTaskId) != null
  ) {
    return OPER8_MCP_TOOLS.update_scheduled_task!;
  }
  const action = fields?.action;
  const actionTool = typeof action === "string" ? ACTION_TOOLS[name]?.(action) : undefined;
  return actionTool !== undefined && Object.hasOwn(OPER8_MCP_TOOLS, actionTool)
    ? OPER8_MCP_TOOLS[actionTool]!
    : OPER8_MCP_TOOLS[name]!;
}

export function resolveOper8McpSummaryAction(
  toolName: string | null | undefined,
  input: unknown,
): Oper8McpToolSummaryAction | null {
  return resolveOper8McpToolDefinition(toolName, input)?.summaryAction ?? null;
}

export function resolveOper8McpToolPresentation(
  toolName: string | null | undefined,
  input?: unknown,
): Oper8McpToolPresentation | null {
  const definition = resolveOper8McpToolDefinition(toolName, input);
  return definition === null ? null : { displayName: definition.displayName, logo: "oper8-app" };
}
