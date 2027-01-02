import { describe, expect, it } from "vite-plus/test";

import { terminalPathText } from "./terminalPath.ts";

const root = "/Users/q/shop";
const text = (path: string, shellCwd: string | null = root, from = root) =>
  terminalPathText({ root: from, path, shellCwd });

describe("terminalPathText", () => {
  it("starts from where the shell stands", () => {
    expect(text("src/cart/total.ts")).toBe("src/cart/total.ts");
    expect(text("src/cart/total.ts", `${root}/src`)).toBe("cart/total.ts");
    expect(text("src/cart/total.ts", `${root}/docs/old`)).toBe("../../src/cart/total.ts");
    expect(text("src", `${root}/src`)).toBe(".");
    expect(text("src/a.ts", "/Users/q")).toBe("shop/src/a.ts");
    expect(text("src/a.ts", "/")).toBe("Users/q/shop/src/a.ts");
  });

  it("gives the full path when the shell is unknown or somewhere else", () => {
    expect(text("src/a.ts", null)).toBe("/Users/q/shop/src/a.ts");
    expect(text("src/a.ts", "/Users/q/shop-old")).toBe("/Users/q/shop/src/a.ts");
  });

  it("quotes what a shell would read as more than a name", () => {
    expect(text("My notes/a.md")).toBe("'My notes/a.md'");
    expect(text("it's $(rm -rf x).md")).toBe("'it'\\''s $(rm -rf x).md'");
    expect(text("app/[id]/page.tsx")).toBe("'app/[id]/page.tsx'");
    expect(text("=ls")).toBe("'=ls'");
    expect(text("~")).toBe("'~'");
    expect(text("cafe\u0301/über.txt")).toBe("cafe\u0301/über.txt");
    expect(text("-rf")).toBe("./-rf");
  });

  it("never types a name that holds a control character", () => {
    expect(text("a\nrm -rf x")).toBeNull();
    expect(text("a\u001b[201~x")).toBeNull();
    expect(text("a\u009bx")).toBeNull();
  });

  it("writes Windows paths for a Windows machine", () => {
    const shop = "C:\\work\\shop";
    expect(text("src/a.ts", null, shop)).toBe("C:\\work\\shop\\src\\a.ts");
    expect(text("My notes/a.md", shop, shop)).toBe('"My notes\\a.md"');
    expect(text("$(calc).md", shop, shop)).toBe("'$(calc).md'");
    expect(text("a.ts", null, "\\\\nas\\shop")).toBe("\\\\nas\\shop\\a.ts");
  });
});
