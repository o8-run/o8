import { expect, it } from "@effect/vitest";

import { firstWords } from "./firstWords.ts";

it("takes the sentence that says what came of the work", () => {
  const said = [
    ["Merged. The phone gets it with the next update, about ten minutes from now.", null],
    [
      "## Result\n\n**What changed:**\n- `~/shop/src/orders.ts` rounds to the cent",
      "orders.ts rounds to the cent",
    ],
    ["```sh\nnpm test\n```\n| a | b |\n|---|---|\nAll 41 tests pass.", "All 41 tests pass."],
    ["Merged: https://github.com/a/b/pull/25", "Merged: https://github.com/a/b/pull/25"],
    ["See [the page](https://a.b/c), then say **yes** or no.", "See the page, then say yes or no."],
    ["完成了。所有测试都通过了，可以合并。", "完成了。所有测试都通过了，可以合并。"],
    ["Done:", "Done"],
    ["```\nonly code\n```", null],
  ] as const;
  for (const [reply, words] of said.slice(1)) expect(firstWords(reply)).toBe(words);
  // One word is no result, so the sentence after it comes along.
  expect(firstWords(said[0][0])).toBe(said[0][0]);
  expect(firstWords(`${"word ".repeat(80)}end.`)?.length).toBeLessThanOrEqual(181);
});
