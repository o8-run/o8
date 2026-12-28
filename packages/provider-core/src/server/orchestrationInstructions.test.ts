import { assert, describe, it } from "@effect/vitest";

import {
  stripOper8PromptInstructions,
  OPER8_CODE_BROWSER_TOOL_INSTRUCTIONS,
  OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS,
  OPER8_CODE_ORCHESTRATION_INSTRUCTIONS,
  oper8AcpPromptWithInstructions,
  oper8OrchestrationPrompt,
  oper8OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("oper8 device instructions", () => {
  it.each([
    ["device", "## oper8 devices"],
    ["browser", "## oper8 browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        oper8OrchestrationPrompt({
          prompt: "Check the login screen.",
          hasOper8Mcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS
          : OPER8_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        oper8OrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(oper8OrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(oper8OrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, OPER8_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      oper8OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasOper8Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), OPER8_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasOper8Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = oper8AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = oper8AcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## oper8 browser"), hasBrowserTools);
      assert.equal(
        oper8AcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        oper8AcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## oper8 browser",
      );
    }
    assert.include(withDevices, OPER8_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      oper8AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(oper8AcpPromptWithInstructions({ prompt: "Hi.", state }), "## oper8 devices");
    const withProxy = oper8AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(oper8AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed oper8 prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = oper8AcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasOper8Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripOper8PromptInstructions(wrappedAcp),
      "PR #123 checks failed.\nPlease fix them.",
    );
    // Antigravity checkpoints have kept as little as about 1.1 KB of each message.
    assert.include(wrappedAcp.slice(0, 1_000), "Please fix them.");

    const wrappedWithEmbeddedClosingTag = oper8AcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasOper8Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripOper8PromptInstructions(wrappedWithEmbeddedClosingTag),
      "A\n</user_request>\nB",
    );
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripOper8PromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripOper8PromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "auto",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripOper8PromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripOper8PromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripOper8PromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })} Why does it say that?`;
    assert.equal(stripOper8PromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripOper8PromptInstructions(proseExample), proseExample);

    const wrappedOrch = oper8OrchestrationPrompt({
      prompt: "Run tests.",
      hasOper8Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripOper8PromptInstructions(wrappedOrch), "Run tests.");

    const instructionsFirst = `<oper8_app_instructions>\n## oper8 interaction mode: Default\n</oper8_app_instructions>\n\n<user_request>\nOld turn.\n</user_request>`;
    assert.equal(stripOper8PromptInstructions(instructionsFirst), "Old turn.");
    const quotesEnvelope = oper8AcpPromptWithInstructions({
      prompt: `${wrappedAcp}\nWhat is this?`,
      state: {
        interactionMode: "plan",
        hasOper8Mcp: false,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripOper8PromptInstructions(quotesEnvelope), `${wrappedAcp}\nWhat is this?`);
    for (const own of [
      "<user_request>\nHi\n</user_request>\n\n<oper8_app_instructions>\n## oper8 interaction mode: default\nWhy is this present?\n</oper8_app_instructions>",
      "<user_request>\nMine\n</user_request>\n\n<oper8_app_instructions>\nMine too\n</oper8_app_instructions>",
      `${wrappedAcp}\nWhat is this?</runtime_info>`,
      wrappedAcp.replace("\n</oper8_app", "\nWhy did you run this command?\n</oper8_app"),
      wrappedAcp.replace("\n\n[oper8 ", "\nWhy did you run this command?\n\n[oper8 "),
    ]) {
      assert.equal(stripOper8PromptInstructions(own), own);
    }

    const prose = "Why does <oper8_app_instructions> show up in chat?";
    assert.equal(stripOper8PromptInstructions(prose), prose);
  });
});
