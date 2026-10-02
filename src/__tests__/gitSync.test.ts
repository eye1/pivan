import { describe, expect, it } from "vitest";
import { classifyGitSyncPath } from "../features/git/domain/gitSync";

const ROOT = "/ws";

describe("gitSync path classification", () => {
  it("classifies only operational state files as direct-to-main harness sync paths", () => {
    expect(classifyGitSyncPath(`${ROOT}/README.md`, ROOT).className).toBe("harness");
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/INDEX.md`, ROOT).className).toBe("harness");
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/epic.md`, ROOT).className).toBe("harness");
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/repos.md`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/checklist.md`, ROOT).className).toBe(
      "harness",
    );
    expect(classifyGitSyncPath(`${ROOT}/epics/E0007/T0114/trace.md`, ROOT).className).toBe(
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

  it("enrolls only exact canonical and legacy lifecycle paths", () => {
    const task = `${ROOT}/epics/E0005-pivan/T1125-task`;
    for (const name of ["delivery-facts.json", "close-operation.json", "closure.json"]) {
      expect(classifyGitSyncPath(`${task}/state/${name}`, ROOT).className).toBe("harness");
      expect(classifyGitSyncPath(`${task}/${name}`, ROOT).className).toBe("harness");
      expect(classifyGitSyncPath(`${task}/state/nested/${name}`, ROOT).className).toBe("workspace");
      expect(classifyGitSyncPath(`${task}/content/${name}`, ROOT).className).toBe("workspace");
      expect(
        classifyGitSyncPath(`/foreign/epics/E0005-pivan/T1125-task/state/${name}`, ROOT).className,
      ).toBe("ignored");
    }
    for (const name of ["unknown.json", ".lifecycle-migration.json", "closure.json.bak"]) {
      expect(classifyGitSyncPath(`${task}/state/${name}`, ROOT).className).toBe("workspace");
    }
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

  it("rejects non-epic-root repos.md paths from harness classification", () => {
    expect(classifyGitSyncPath(`${ROOT}/repos.md`, ROOT).className).toBe("workspace");
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0837-task/repos.md`, ROOT).className,
    ).toBe("workspace");
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0837-task/content/repos.md`, ROOT)
        .className,
    ).toBe("workspace");
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/content/repos.md`, ROOT).className,
    ).toBe("workspace");
    expect(classifyGitSyncPath(`${ROOT}/repos/pivan/docs/repos.md`, ROOT).className).toBe(
      "ignored",
    );
    expect(classifyGitSyncPath(`${ROOT}/repohub-gui/docs/repos.md`, ROOT).className).toBe(
      "workspace",
    );
    expect(classifyGitSyncPath(`${ROOT}/.agents/skills/example/repos.md`, ROOT).className).toBe(
      "workspace",
    );
  });

  it("rejects non-root tech-spec paths from harness classification", () => {
    // epic-level tech-spec.md is not a root task artifact
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/tech-spec.md`, ROOT).className,
    ).toBe("workspace");

    // content/ subdirectory is reviewed deliverable, not operational state
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0650-task/content/tech-spec.md`, ROOT)
        .className,
    ).toBe("workspace");

    // differently named spec files are not operational state
    expect(
      classifyGitSyncPath(`${ROOT}/epics/E0007-repohub-gui/T0650-task/tech-spec-draft.md`, ROOT)
        .className,
    ).toBe("workspace");

    // source-repository specs are not operational state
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
