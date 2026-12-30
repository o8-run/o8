/* oxlint-disable oper8/no-mock-soup-in-tests -- the socket is the only fake layer; the whole app runs above it */
import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { MessageId, type ThreadId, TurnItemId } from "@oper8/contracts/baseSchemas";
import {
  forwardedAnswerRecord,
  withForwardedAnswer,
} from "@oper8/shared/composerContextReferences";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { useComposerDraftStore } from "~/composerDraftStore";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const named = (id: string, title: string): FakeThread => ({ ...threadWithHistory(id, 1), title });
const refOf = ({ id }: { id: ThreadId }) => scopeThreadRef(ENVIRONMENT_ID, id);
const draftOf = (thread: FakeThread) =>
  useComposerDraftStore.getState().getComposerDraft(refOf(thread));

it("forwards an answer into another chat's message box, above what was typed there", async () => {
  const bug = named("forward-bug", "Find the bug");
  const fix = named("forward-fix", "Fix the bug");
  const docs = named("forward-docs", "Write the docs");
  using _environment = installFakeEnvironment([bug, fix, docs], { acceptCommands: true });
  useComposerDraftStore.getState().setPrompt(refOf(fix), "Please fix this");
  await using app = await openApp(`/${ENVIRONMENT_ID}/${bug.id}`);
  await expect.element(page.getByText("Answer 0 for forward-bug.")).toBeVisible();

  const button = page.getByRole("button", { name: "Forward to another chat" });
  const search = page.getByPlaceholder("Forward to…");
  await userEvent.click(button);
  await expect.element(search).toHaveFocus();
  const options = page.getByRole("option");
  await expect.element(options.nth(2)).toHaveTextContent("New chat in this project");
  expect(options.elements().some((row) => row.textContent?.includes("Find the bug"))).toBe(false);
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();

  await userEvent.click(button);
  await userEvent.fill(search, "fix");
  await expect.element(options.first()).toHaveTextContent("Fix the bugrender");
  await userEvent.keyboard("{ArrowDown}{ArrowUp}{Enter}");

  await expect.element(page.getByText("Answer 0 for forward-fix.")).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${fix.id}`);
  const chip = page.getByRole("button", { name: "Forwarded from Find the bug. Show details" });
  await expect.element(chip).toBeVisible();
  expect(draftOf(fix)?.prompt).toMatch(/^\[Forwarded from Find the bug\]\(\S+\)\nPlease fix this$/);
  expect(draftOf(fix)?.threadContexts[0]?.forwarded?.text).toContain("Answer 0 for forward-bug.");
  expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);

  await userEvent.hover(chip);
  await expect.element(page.getByText("Answer 0 for forward-bug.")).toBeVisible();
});

it("forwards an answer into a new chat of the same project", async () => {
  const bug = named("forward-new", "Find the bug");
  using _environment = installFakeEnvironment([bug], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${bug.id}`);
  await userEvent.click(page.getByRole("button", { name: "Forward to another chat" }));
  await userEvent.click(page.getByRole("option", { name: "New chat in this project" }));

  await expect
    .element(page.getByRole("button", { name: "Forwarded from Find the bug. Show details" }))
    .toBeVisible();
  expect(app.router.state.location.pathname).toMatch(/^\/draft\//);
});

it("folds the forwarded answer in the sent message and links back to it", async () => {
  const bug = named("forward-source", "Find the bug");
  const fix = named("forward-sent", "Fix the bug");
  const record = forwardedAnswerRecord({
    source: refOf(bug),
    title: bug.title,
    label: "Forwarded from Find the bug",
    messageId: MessageId.make("forward-source-assistant-0"),
    itemId: TurnItemId.make("forward-source-assistant-0"),
    text: "Answer 0 for forward-source.\n\n- checked `Sidebar.tsx`",
  });
  const items = fix.items.map((item) =>
    item.type === "user_message"
      ? {
          ...item,
          text: withForwardedAnswer("Please fix this", record),
          context: { version: 1 as const, records: [record] },
        }
      : item,
  );
  using _environment = installFakeEnvironment([bug, { ...fix, items }]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${fix.id}`);
  const card = page.getByRole("button", { name: "Forwarded from Find the bug. Show details" });
  await expect.element(card).toBeVisible();
  await expect.element(page.getByText("Please fix this", { exact: true })).toBeVisible();

  await userEvent.click(card);
  await userEvent.click(page.getByRole("link", { name: "Go to the answer" }));
  await expect.element(page.getByText("Answer 0 for forward-source.")).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${bug.id}`);
});
