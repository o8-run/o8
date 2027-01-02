import { EnvironmentId, ProjectId } from "@oper8/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { pullRequestFilterProjects } from "@oper8/client-runtime/pull-request-project-filter";

const cups = EnvironmentId.make("env-cups");
const nucbox = EnvironmentId.make("env-nucbox");
const labels = new Map([
  [cups, "cups"],
  [nucbox, "nucbox-1"],
]);

function project(
  id: string,
  environmentId = nucbox,
  canonicalKey: string | null = "github.com/o8-run/oper8",
) {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: "oper8",
    workspaceRoot: `/work/${id}`,
    repositoryIdentity: canonicalKey === null ? null : { canonicalKey },
    faviconPath: `${id}/favicon.png`,
  };
}

describe("pull request project filter choices", () => {
  it("collapses three checkouts on one server without dropping another server's copy", () => {
    const projects = [
      project("main"),
      project("worktree-1"),
      project("worktree-2"),
      project("main", cups),
    ];

    const choices = pullRequestFilterProjects(projects, labels);

    expect(choices.map(({ id, environmentId, title }) => ({ id, environmentId, title }))).toEqual([
      { id: "main", environmentId: cups, title: "oper8 · cups" },
      { id: "main", environmentId: nucbox, title: "oper8 · nucbox-1" },
    ]);
    expect(choices[1]?.workspaceRoot).toBe("/work/main");
    expect(choices[1]?.faviconPath).toBe("main/favicon.png");
  });

  it("offers an archived project only while it is the one picked", () => {
    const archived = {
      ...project("old", nucbox, "github.com/o8-run/o8"),
      archivedAt: "2026-12-13T10:30:30.414Z",
    };
    const projects = [archived, { ...project("main"), archivedAt: null }];

    expect(pullRequestFilterProjects(projects, labels).map(({ id }) => id)).toEqual(["main"]);
    expect(pullRequestFilterProjects(projects, labels, archived)).toHaveLength(2);
  });
});
