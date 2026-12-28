import { describe, expect, it } from "vite-plus/test";

import { changesIn, heldForPackages, type PackageChange, readManifest } from "./newPackages.ts";

const uses = (path: string, content: string) =>
  Object.fromEntries(readManifest(path, content)!.uses);

describe("readManifest", () => {
  it("lists outside packages by the name their registry knows, and leaves the project's own out", () => {
    expect(
      uses(
        "packages/a/package.json",
        JSON.stringify({
          name: "@acme/a",
          dependencies: { "@acme/b": "workspace:*", pad: "npm:left-pad@1.3.0", effect: "catalog:" },
          devDependencies: { local: "file:../local", vite: "^8.0.0" },
        }),
      ),
    ).toEqual({ "left-pad": "1.3.0", effect: "catalog:", vite: "^8.0.0" });
    expect(
      uses(
        "pnpm-workspace.yaml",
        "packages: [a]\ncatalog:\n  effect: 4.2.2\ncatalogs:\n  x: { y: 1.0.0 }",
      ),
    ).toEqual({ y: "1.0.0", effect: "4.2.2" });
    expect(
      uses(
        "Cargo.toml",
        '[dependencies]\nserde = "1"\nmine = { path = "../mine" }\n[target."cfg(unix)".dependencies]\nn = { package = "nix", version = "0.29" }',
      ),
    ).toEqual({ serde: "1", nix: "0.29" });
    expect(
      uses(
        "pyproject.toml",
        '[project]\ndependencies = ["Requests[socks]>=2.31 ; python_version > \'3.8\'"]\n[tool.poetry.dependencies]\npython = "^3.12"\nmy_lib = "1.0"',
      ),
    ).toEqual({ requests: ">=2.31", "my-lib": "1.0" });
    expect(uses("requirements-dev.txt", "# tools\n-r base.txt\nblack==24.1.0  # pinned\n")).toEqual(
      {
        black: "==24.1.0",
      },
    );
    expect(
      uses(
        "go.mod",
        "module github.com/me/app\n\ngo 1.24\n\nrequire (\n\tgithub.com/a/b v1.2.3\n\tgithub.com/c/d v0.1.0 // indirect\n)",
      ),
    ).toEqual({ "github.com/a/b": "v1.2.3" });
    expect(
      uses("Gemfile", "source 'https://rubygems.org'\ngem 'rails', '~> 8.0'\ngem \"puma\""),
    ).toEqual({ rails: "~> 8.0", puma: "" });
    expect(readManifest("package.json", "{ not json")).toBeNull();
  });
});

describe("heldForPackages", () => {
  const npm = (dependencies: Record<string, string>) =>
    readManifest("package.json", JSON.stringify({ dependencies }))!;
  const held = (
    before: Record<string, string>,
    after: Record<string, string>,
    ages: Record<string, number> = {},
  ) =>
    heldForPackages(
      changesIn(npm(before), npm(after)),
      ({ name }: PackageChange) => ages[name] ?? null,
    );

  it("holds a new package, one from an address, and a release only days old", () => {
    expect(held({ a: "1.0.0" }, { a: "1.0.0", b: "2.0.0" }, { b: 1.5 })).toContain(
      "b (published 1 day ago)",
    );
    expect(held({ a: "1.0.0" }, { a: "github:someone/a" })).toContain("an outside package");
    expect(held({ a: "1.0.0" }, { a: "1.0.1" }, { a: 0.2 })).toContain(
      "a to 1.0.1, published today",
    );
  });

  it("lets a removal and a move to a settled release through", () => {
    expect(held({ a: "1.0.0", b: "1.0.0" }, { a: "1.1.0" }, { a: 30 })).toBeNull();
    expect(held({ a: "1.0.0" }, { a: "1.1.0" })).toBeNull();
  });
});
