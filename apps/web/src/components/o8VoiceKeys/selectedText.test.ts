import { describe, expect, it } from "vite-plus/test";

import { paragraphsOf } from "./selectedText";

describe("paragraphsOf", () => {
  it.each([
    [
      "joins lines a mail broke to fit its width",
      "The venue confirmed the date and they want the second\npayment by January 15, otherwise the room goes to the next\ncouple on the list.\n\nBest,\nDana",
      "The venue confirmed the date and they want the second payment by January 15, otherwise the room goes to the next couple on the list.\n\nBest,\n\nDana",
    ],
    [
      "keeps a web page's heading apart from its text",
      "The harbor\nFog kept the harbor quiet until noon, and nobody on the pier said a word",
      "The harbor\n\nFog kept the harbor quiet until noon, and nobody on the pier said a word",
    ],
    ["keeps a short list as lines", "Milk\nEggs\nBread", "Milk\n\nEggs\n\nBread"],
    [
      "keeps long list items apart",
      "- Send the invoice to the venue before Friday the 15th\n- Ask Dana about the flowers and the second payment",
      "- Send the invoice to the venue before Friday the 15th\n\n- Ask Dana about the flowers and the second payment",
    ],
    ["has nothing to read in blank space", " \n\t\n", ""],
  ])("%s", (_name, selected, text) => {
    expect(paragraphsOf(selected)).toBe(text);
  });
});
