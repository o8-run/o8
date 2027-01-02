import { describe, expect, it } from "vite-plus/test";

import { symonPageHtml } from "./symonPage.ts";

const encode = (html: string) => btoa(String.fromCharCode(...new TextEncoder().encode(html)));

describe("symonPageHtml", () => {
  it("shuts the network off before any of the page runs, after its doctype", () => {
    const page = symonPageHtml(encode("<!DOCTYPE html><script>fetch('/x')</script><p>Café</p>"));
    expect(
      page.startsWith(
        '<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src \'none\';',
      ),
    ).toBe(true);
    expect(page).toContain("<p>Café</p>");
    expect(symonPageHtml(encode("<p>no doctype</p>")).startsWith("<meta http-equiv")).toBe(true);
  });
});
