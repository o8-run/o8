import { ProviderInstanceId } from "@oper8/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import {
  findModelOnce,
  modelOnceChoices,
  modelOnceFor,
  type ModelOnceCandidate,
} from "./o8ModelOnce.ts";

const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");
const effort = {
  optionDescriptors: [
    {
      id: "effort",
      label: "Effort",
      type: "select" as const,
      role: "reasoning" as const,
      options: [
        { id: "medium", label: "Medium" },
        { id: "high", label: "High", isDefault: true },
      ],
    },
  ],
};
const model = (
  instanceId: typeof claude,
  slug: string,
  extra: Partial<ModelOnceCandidate> = {},
): ModelOnceCandidate => ({
  instanceId,
  providerName: instanceId,
  model: slug,
  name: slug,
  capabilities: effort,
  ...extra,
});
const chat = {
  selection: {
    instanceId: claude,
    model: "sonnet",
    options: [{ id: "fastMode", value: true }],
  },
  runtimeMode: "full-access" as const,
};

it("lists the chat's provider first and picks an effort without losing the chat's other options", () => {
  const choices = modelOnceChoices(
    [model(codex, "gpt"), model(claude, "opus"), model(claude, "sonnet")],
    chat,
  );
  expect(choices.map(({ name, own }) => [name, own])).toEqual([
    ["claudeAgent", true],
    ["codex", false],
  ]);
  const [opus, sonnet] = choices[0]!.models;
  expect(findModelOnce(choices, opus!.efforts[0]!.key)).toEqual({
    instanceId: claude,
    model: "opus",
    options: [{ id: "effort", value: "medium" }],
  });
  const [medium, high] = sonnet!.efforts;
  expect(medium!.selection.options).toEqual([
    { id: "fastMode", value: true },
    { id: "effort", value: "medium" },
  ]);
  expect(modelOnceFor(medium!.selection, chat.selection)).toBe(medium!.selection);
  expect(high!.current).toBe(true);
  expect(modelOnceFor(high!.selection, chat.selection)).toBeUndefined();
});

it("offers nothing a chat cannot use, and nothing at all when only its own model is left", () => {
  const plain = { capabilities: null };
  expect(
    modelOnceChoices(
      [
        model(claude, "sonnet", plain),
        model(codex, "gpt", { runtimeModes: ["approval-required"] }),
      ],
      chat,
    ),
  ).toEqual([]);
});

it("keeps the chat's model and favorites when a provider lists more than fit", () => {
  const many = Array.from({ length: 40 }, (_, index) => model(claude, `m${index}`));
  many[30] = model(claude, "m30", { favorite: true });
  const [own] = modelOnceChoices([...many, model(claude, "sonnet")], chat);
  expect(own!.models.map(({ name }) => name)).toEqual([
    ...Array.from({ length: 10 }, (_, index) => `m${index}`),
    "m30",
    "sonnet",
  ]);
});
