import { describe, expect, it } from "vitest";
import { makeWorkspaceSummary } from "./factories";
import { buildAncestorPaths, buildProjectTree, findTaskForPath } from "../parsers/project-tree";

describe("buildProjectTree", () => {
  it("builds nested nodes recursively from directory entries", () => {
    const tree = buildProjectTree(
      [
        { name: "src", path: "/ws/src", isDirectory: true, isFile: false },
        { name: "README.md", path: "/ws/README.md", isDirectory: false, isFile: true },
      ],
      {
        "/ws/src": [
          { name: "App.tsx", path: "/ws/src/App.tsx", isDirectory: false, isFile: true },
          { name: "lib", path: "/ws/src/lib", isDirectory: true, isFile: false },
        ],
        "/ws/src/lib": [
          { name: "format.ts", path: "/ws/src/lib/format.ts", isDirectory: false, isFile: true },
        ],
      },
    );

    expect(tree).toEqual([
      {
        id: "/ws/src",
        name: "src",
        path: "/ws/src",
        isDirectory: true,
        isFile: false,
        children: [
          {
            id: "/ws/src/App.tsx",
            name: "App.tsx",
            path: "/ws/src/App.tsx",
            isDirectory: false,
            isFile: true,
            children: [],
          },
          {
            id: "/ws/src/lib",
            name: "lib",
            path: "/ws/src/lib",
            isDirectory: true,
            isFile: false,
            children: [
              {
                id: "/ws/src/lib/format.ts",
                name: "format.ts",
                path: "/ws/src/lib/format.ts",
                isDirectory: false,
                isFile: true,
                children: [],
              },
            ],
          },
        ],
      },
      {
        id: "/ws/README.md",
        name: "README.md",
        path: "/ws/README.md",
        isDirectory: false,
        isFile: true,
        children: [],
      },
    ]);
  });
});

describe("buildAncestorPaths", () => {
  it("returns root only when target is outside the root", () => {
    expect(buildAncestorPaths("/ws", "/other/file.md")).toEqual(["/ws"]);
  });

  it("returns root only when target equals root", () => {
    expect(buildAncestorPaths("/ws", "/ws")).toEqual(["/ws"]);
  });

  it("returns each nested ancestor under the root", () => {
    expect(buildAncestorPaths("/ws", "/ws/src/lib/format.ts")).toEqual([
      "/ws",
      "/ws/src",
      "/ws/src/lib",
      "/ws/src/lib/format.ts",
    ]);
  });
});

describe("findTaskForPath", () => {
  it("returns the matching epic and task when present", () => {
    const summary = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "In progress",
          tasks: [
            {
              id: "T112",
              slug: "coverage-expansion-tests",
              path: "/ws/epics/E0007-repohub-gui/T112-coverage-expansion-tests",
              hasChecklist: true,
              latestVersion: "v1",
              statusText: "In progress",
              progressText: "5%",
              progressPercent: 5,
              lock: null,
            },
          ],
        },
      ],
    });

    expect(
      findTaskForPath(summary, "/ws/epics/E0007-repohub-gui/T112-coverage-expansion-tests"),
    ).toEqual({
      epic: summary.epics[0],
      task: summary.epics[0]?.tasks[0],
    });
  });

  it("returns null when the task path is missing", () => {
    const summary = makeWorkspaceSummary({ epics: [] });
    expect(findTaskForPath(summary, "/ws/missing-task")).toBeNull();
  });
});
