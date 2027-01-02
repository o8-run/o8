import { MessageId } from "@oper8/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { mergeO8Prompts } from "./o8Prompts.ts";

const prompts = (ids: string) =>
  [...ids].map((id) => ({ messageId: MessageId.make(id), line: id }));
const order = (loaded: string, listed: string) =>
  mergeO8Prompts(prompts(loaded), prompts(listed))
    .map(({ messageId }) => messageId)
    .join("");

it.each([
  { case: "older messages the device has not loaded", loaded: "yz", listed: "abyz", all: "abyz" },
  { case: "history a fork inherits", loaded: "12ab", listed: "ab", all: "12ab" },
  { case: "a message still on its way", loaded: "ab!", listed: "ab", all: "ab!" },
  { case: "a server without the list", loaded: "ab", listed: "", all: "ab" },
])("lists every message once and in order, with $case", ({ loaded, listed, all }) => {
  expect(order(loaded, listed)).toBe(all);
});
