// @ts-nocheck
import { describe, expect, it } from "vitest";
import {
  classifyGroups,
  cleanupPlan,
  defaultRepositoriesRoot,
  groupProcesses,
  parseLsofCwd,
  parseLsofListeningPorts,
  parsePsOutput,
  processKind,
} from "../../scripts/dev_process_audit_lib.mjs";

const options = {
  repoRoot: "/repo/repos/repohub-gui",
  worktreeRoot: "/repo/repos/_worktrees/repohub-gui",
  currentTaskId: "T276",
};

function proc(overrides: Partial<any>) {
  return {
    pid: 100,
    ppid: 1,
    pgid: 10,
    rssKb: 1024,
    etime: "01:00:00",
    stat: "S",
    command: "npm run dev",
    cwd: "/repo/repos/_worktrees/repohub-gui/e0007-t226-old-task",
    ports: [],
    ...overrides,
  };
}

describe("dev process audit helper", () => {
  it("honors an explicit external repositories root containing spaces", () => {
    const previous = process.env.PIVAN_REPOSITORIES_ROOT;
    process.env.PIVAN_REPOSITORIES_ROOT = "/Application Support/Pivan repositories";
    expect(defaultRepositoriesRoot()).toBe("/Application Support/Pivan repositories");
    if (previous === undefined) delete process.env.PIVAN_REPOSITORIES_ROOT;
    else process.env.PIVAN_REPOSITORIES_ROOT = previous;
  });

  it("parses ps and lsof output without truncating commands", () => {
    const processes = parsePsOutput(
      " 123 1 99 2048 02:03:04 S node /repo/repos/_worktrees/repohub-gui/e0007-t226-old-task/node_modules/.bin/vite --host 127.0.0.1\n",
    );

    expect(processes).toHaveLength(1);
    expect(processes[0].command).toContain(
      "node /repo/repos/_worktrees/repohub-gui/e0007-t226-old-task",
    );
    expect(parseLsofCwd("p123\nn/repo/repos/repohub-gui\n")).toBe("/repo/repos/repohub-gui");
    expect(parseLsofListeningPorts("p123\nn*:15123 (LISTEN)\nn127.0.0.1:18123 (LISTEN)\n")).toEqual(
      [15123, 18123],
    );
  });

  it("groups npm, vite, and esbuild processes by process group and classifies closed orphan groups as stale", () => {
    const groups = groupProcesses(
      [
        proc({ pid: 201, ppid: 1, pgid: 200, command: "npm run dev" }),
        proc({
          pid: 202,
          ppid: 201,
          pgid: 200,
          command:
            "node /repo/repos/_worktrees/repohub-gui/e0007-t226-old-task/node_modules/.bin/vite",
          ports: [15226],
        }),
        proc({
          pid: 203,
          ppid: 202,
          pgid: 200,
          command:
            "/repo/repos/_worktrees/repohub-gui/e0007-t226-old-task/node_modules/@esbuild/darwin-arm64/bin/esbuild --service=0.27.7 --ping",
        }),
      ],
      options,
    );
    const classified = classifyGroups(groups, {
      ...options,
      taskStates: new Map([["T226", { status: "✅ Done", hasLock: false }]]),
    });

    expect(classified).toHaveLength(1);
    expect(classified[0].classification).toBe("stale");
    expect(classified[0].taskIds).toEqual(["T226"]);
    expect(cleanupPlan(classified).map((item) => item.pid)).toEqual([203, 202, 201]);
  });

  it("recognizes app support worktree roots with spaces", () => {
    const appRoot = "/Users/dev/Library/Application Support/com.pivan.app/worktrees/repohub-gui";
    const groups = groupProcesses(
      [
        proc({
          cwd: `${appRoot}/e0007-t531-spotlight-safe-app-support-worktrees`,
          command: `node ${appRoot}/e0007-t531-spotlight-safe-app-support-worktrees/node_modules/.bin/vite`,
        }),
      ],
      { ...options, worktreeRoot: appRoot },
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].worktrees).toEqual(["e0007-t531-spotlight-safe-app-support-worktrees"]);
    expect(groups[0].taskIds).toEqual(["T531"]);
  });

  it("preserves the current task and locked task worktrees", () => {
    const groups = groupProcesses(
      [
        proc({
          pid: 301,
          pgid: 300,
          cwd: "/repo/repos/_worktrees/repohub-gui/e0007-t276-smoke-dev-process-cleanup",
        }),
        proc({
          pid: 401,
          pgid: 400,
          cwd: "/repo/repos/_worktrees/repohub-gui/e0007-t277-active-task",
        }),
      ],
      options,
    );
    const classified = classifyGroups(groups, {
      ...options,
      taskStates: new Map([
        ["T276", { status: "🟡 In progress", hasLock: true }],
        ["T277", { status: "🟡 In progress", hasLock: true }],
      ]),
    });

    expect(classified.map((group) => group.classification)).toEqual(["preserve", "preserve"]);
    expect(cleanupPlan(classified)).toEqual([]);
  });

  it("classifies current and legacy Pivan executables with bounded compatibility", () => {
    expect(
      processKind(proc({ command: "/Applications/Pivan.app/Contents/MacOS/Pivan", cwd: "" })),
    ).toBe("production-pivan");
    expect(
      processKind(proc({ command: "/Applications/Pivan.app/Contents/MacOS/repohub-gui", cwd: "" })),
    ).toBe("legacy-production-pivan");
    expect(processKind(proc({ command: "/repo/src-tauri/target/debug/Pivan", cwd: "" }))).toBe(
      "debug-pivan",
    );
    expect(
      processKind(proc({ command: "/repo/src-tauri/target/debug/repohub-gui", cwd: "" })),
    ).toBe("legacy-debug-pivan");
  });

  it("preserves production app and Tailwind language server processes", () => {
    const groups = groupProcesses(
      [
        proc({
          pid: 501,
          pgid: 500,
          command: "/Users/me/Applications/Pivan.app/Contents/MacOS/Pivan",
          cwd: "/repo/repos/repohub-gui",
        }),
        proc({
          pid: 601,
          pgid: 600,
          command: "node tailwindcss-language-server --stdio",
          cwd: "/Applications/IntelliJ IDEA.app",
        }),
      ],
      options,
    );
    const classified = classifyGroups(groups, { ...options, taskStates: new Map() });

    expect(classified.map((group) => group.classification)).toEqual(["preserve", "preserve"]);
  });

  it("refuses ambiguous Pivan dev processes without an orphan or tauri-config stale signal", () => {
    const groups = groupProcesses(
      [
        proc({
          pid: 701,
          ppid: 42,
          pgid: 700,
          cwd: "/repo/repos/_worktrees/repohub-gui/e0007-t226-old-task",
          command:
            "node /repo/repos/_worktrees/repohub-gui/e0007-t226-old-task/node_modules/.bin/vite",
        }),
      ],
      options,
    );
    const classified = classifyGroups(groups, {
      ...options,
      taskStates: new Map([["T226", { status: "✅ Done", hasLock: false }]]),
    });

    expect(classified[0].classification).toBe("ambiguous");
    expect(cleanupPlan(classified)).toEqual([]);
  });
});
