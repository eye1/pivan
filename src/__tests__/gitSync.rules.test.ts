import { describe, expect, it } from "vitest";
import { classifyGitSyncPath } from "../features/git/domain/gitSync";

const ROOT = "/ws";

describe("gitSync path classification", () => {
  it("classifies only operational state files as direct-to-main harness sync paths", () => {
    expect(classifyGitSyncPath(`${ROOT}/README.md`, ROOT).className).toBe("harness");
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/INDEX.md`, ROOT).className).toBe("harness");
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/epic.md`, ROOT).className).toBe("harness");
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/repos.json`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/checklist.md`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/trace.md`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/review.md`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/kanban.json`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/.lock`, ROOT).className).toBe("harness");
    expect(
      classifyGitSyncPath(
        `${ROOT}/epics/E0007-repohub-gui/T0150-main-state-sync-for-feature-branches/checklist.md`,
        ROOT,
      ).className,
    ).toBe("harness");
    expect(
      classifyGitSyncPath(
        `${ROOT}/epics/E0007-repohub-gui/T0150-main-state-sync-for-feature-branches/trace.md`,
        ROOT,
      ).className,
    ).toBe("harness");
    expect(
      classifyGitSyncPath(
        `${ROOT}/epics/E0007-repohub-gui/T0650-tech-spec-harness-autocommit/tech-spec.md`,
        ROOT,
      ).className,
    ).toBe("harness");
  });

  it("classifies a Markdown brief directly in an epic's briefs folder as harness state", () => {
    expect(classifyGitSyncPath(`${ROOT}/epics/E0005-pivan/briefs/feature.md`, ROOT).className).toBe(
      "harness",
    );
  });

  it("keeps reviewed deliverables out of direct-to-main harness sync", () => {
    expect(classifyGitSyncPath(`${ROOT}/.agents/commands/rh-task.md`, ROOT).className).toBe(
      "workspace",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/plan.md`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/content/spec.md`, ROOT).className).toBe(
      "workspace",
    );
    expect(classifyGitSyncPath(`${ROOT}/repohub-gui/src/App.tsx`, ROOT).className).toBe(
      "workspace",
    );
  });

  it("classifies ordinary non-repos workspace files as workspace eligible", () => {
    const result = classifyGitSyncPath(`${ROOT}/repohub-gui/src/App.tsx`, ROOT);
    expect(result).toEqual({
      path: `${ROOT}/repohub-gui/src/App.tsx`,
      relativePath: "repohub-gui/src/App.tsx",
      className: "workspace",
    });
  });

  it("ignores repos, generated, outside-workspace, and workspace-root paths", () => {
    expect(classifyGitSyncPath(`${ROOT}/repos/km-payment/src/index.ts`, ROOT).className).toBe(
      "ignored",
    );
    expect(
      classifyGitSyncPath(`${ROOT}/repohub-gui/node_modules/vite/index.js`, ROOT).className,
    ).toBe("ignored");
    expect(
      classifyGitSyncPath(`${ROOT}/repohub-gui/src-tauri/target/debug/app`, ROOT).className,
    ).toBe("ignored");
    expect(classifyGitSyncPath(`/other/file.ts`, ROOT).className).toBe("ignored");
    expect(classifyGitSyncPath(ROOT, ROOT).className).toBe("ignored");
  });

  it("allows exactly epic-root notes, not nested or external notes", () => {
    expect(classifyGitSyncPath(`${ROOT}/epics/E0005-pivan/notes.md`, ROOT).className).toBe(
      "harness",
    );
    for (const path of [
      "notes.md",
      "epics/notes.md",
      "epics/E0005-pivan/T0908-task/notes.md",
      "epics/E0005-pivan/content/notes.md",
      "epics/E0005-pivan/nested/notes.md",
      "epics/E0005-pivan/../notes.md",
      "epics/E0005-pivan/notes.md/child",
      "src/notes.md",
      ".agents/prompts/notes.md",
    ]) {
      expect(classifyGitSyncPath(`${ROOT}/${path}`, ROOT).className).toBe("workspace");
    }
    for (const path of [
      `${ROOT}/repos/pivan/notes.md`,
      "/other/epics/E0005-pivan/notes.md",
      `${ROOT}-other/epics/E0005-pivan/notes.md`,
    ]) {
      expect(classifyGitSyncPath(path, ROOT).className).toBe("ignored");
    }
  });

  it("allows exactly the epic-root decision log as authored operational state", () => {
    expect(classifyGitSyncPath(`${ROOT}/epics/E0005-pivan/decisions.md`, ROOT).className).toBe(
      "harness",
    );
    for (const path of [
      "decisions.md",
      "epics/decisions.md",
      "epics/E0005-pivan/trace.md",
      "epics/E0005-pivan/content/decisions.md",
      "epics/E0005-pivan/nested/decisions.md",
      "epics/E0005-pivan/decisions.md/child",
      "src/decisions.md",
    ]) {
      expect(classifyGitSyncPath(`${ROOT}/${path}`, ROOT).className).toBe("workspace");
    }
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0005-pivan/T0001-task/trace.md`, ROOT).className,
    ).toBe("harness");
  });

  it("rejects non-epic-root repos.json paths from harness classification", () => {
    expect(classifyGitSyncPath(`${ROOT}/repos.json`, ROOT).className).toBe("workspace");
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0837-task/repos.json`, ROOT).className,
    ).toBe("workspace");
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0837-task/content/repos.json`, ROOT)
        .className,
    ).toBe("workspace");
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/content/repos.json`, ROOT).className,
    ).toBe("workspace");
    expect(classifyGitSyncPath(`${ROOT}/repos/pivan/docs/repos.json`, ROOT).className).toBe(
      "ignored",
    );
    expect(classifyGitSyncPath(`${ROOT}/repohub-gui/docs/repos.json`, ROOT).className).toBe(
      "workspace",
    );
    expect(classifyGitSyncPath(`${ROOT}/.agents/skills/example/repos.json`, ROOT).className).toBe(
      "workspace",
    );
  });

  it("rejects non-root tech-spec paths from harness classification", () => {
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/tech-spec.md`, ROOT).className,
    ).toBe("workspace");

    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0650-task/content/tech-spec.md`, ROOT)
        .className,
    ).toBe("workspace");

    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0650-task/tech-spec-draft.md`, ROOT)
        .className,
    ).toBe("workspace");

    expect(classifyGitSyncPath(`${ROOT}/repohub-gui/docs/tech-spec.md`, ROOT).className).toBe(
      "workspace",
    );
  });

  it("treats deleted or missing path strings as classifiable without filesystem access", () => {
    const result = classifyGitSyncPath(`${ROOT}/tmp/deleted-note.md`, ROOT);
    expect(result.className).toBe("workspace");
    expect(result.relativePath).toBe("tmp/deleted-note.md");
  });
});
