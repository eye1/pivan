import { describe, it, expect } from "vitest";
import { agentDiffKey, agentDiffModelPaths, gitDiffKey, gitDiffModelPaths } from "../lib/cockpit";
import { cockpitDiffModelPaths } from "../lib/cockpit";

// ---------------------------------------------------------------------------
// Monaco model isolation — regression guard (T039)
//
// Monaco DiffEditor caches view state (expanded/collapsed regions) by model
// URI. If two renders share a URI, expanded state from a previous render
// persists and hideUnchangedRegions no longer collapses — the whole-file bug.
//
// The fix: key + model paths must be unique per content tuple so Monaco
// always gets a fresh model with no prior view state.
// ---------------------------------------------------------------------------

describe("agentDiffKey", () => {
  it("is stable for identical inputs", () => {
    expect(agentDiffKey("tab-1", 0)).toBe(agentDiffKey("tab-1", 0));
  });

  it("changes when tabId changes", () => {
    expect(agentDiffKey("tab-1", 0)).not.toBe(agentDiffKey("tab-2", 0));
  });

  it("changes when editIdx changes", () => {
    expect(agentDiffKey("tab-1", 0)).not.toBe(agentDiffKey("tab-1", 1));
  });

  it("changes when editIdx switches to total", () => {
    expect(agentDiffKey("tab-1", 0)).not.toBe(agentDiffKey("tab-1", "total"));
  });

  it("all combinations are distinct", () => {
    const keys = new Set([
      agentDiffKey("tab-1", 0),
      agentDiffKey("tab-2", 0),
      agentDiffKey("tab-1", 1),
      agentDiffKey("tab-1", "total"),
    ]);
    expect(keys.size).toBe(4);
  });
});

describe("agentDiffModelPaths", () => {
  it("originalModelPath and modifiedModelPath are different", () => {
    const { originalModelPath, modifiedModelPath } = agentDiffModelPaths("tab-1", 0);
    expect(originalModelPath).not.toBe(modifiedModelPath);
  });

  it("paths change when tabId changes", () => {
    const a = agentDiffModelPaths("tab-1", 0);
    const b = agentDiffModelPaths("tab-2", 0);
    expect(a.originalModelPath).not.toBe(b.originalModelPath);
    expect(a.modifiedModelPath).not.toBe(b.modifiedModelPath);
  });

  it("paths change when editIdx changes", () => {
    const a = agentDiffModelPaths("tab-1", 0);
    const b = agentDiffModelPaths("tab-1", 1);
    expect(a.originalModelPath).not.toBe(b.originalModelPath);
    expect(a.modifiedModelPath).not.toBe(b.modifiedModelPath);
  });

  it("key and model paths change together", () => {
    const key1 = agentDiffKey("tab-1", 0);
    const key2 = agentDiffKey("tab-1", "total");
    const paths1 = agentDiffModelPaths("tab-1", 0);
    const paths2 = agentDiffModelPaths("tab-1", "total");
    expect(key1).not.toBe(key2);
    expect(paths1.modifiedModelPath).not.toBe(paths2.modifiedModelPath);
  });
});

// ---------------------------------------------------------------------------
// Cross-surface isolation — agent-diff and cockpit-diff must not share URIs
//
// Both surfaces can show diffs for the same file. If they produce the same
// model URI, expanded state bleeds across surfaces.
// ---------------------------------------------------------------------------

describe("agent-diff and cockpit-diff model paths never collide", () => {
  it("original model paths differ across surfaces for the same file content", () => {
    const agentPaths = agentDiffModelPaths("tab-1", 0);
    const cockpitPaths = cockpitDiffModelPaths("turn-1", 0, "/src/App.tsx");
    expect(agentPaths.originalModelPath).not.toBe(cockpitPaths.originalModelPath);
    expect(agentPaths.modifiedModelPath).not.toBe(cockpitPaths.modifiedModelPath);
  });

  it("cockpit model paths can include a content version to force fresh diff models", () => {
    const before = cockpitDiffModelPaths("turn-1", "total", "/src/App.tsx", "1:100:10:20");
    const after = cockpitDiffModelPaths("turn-1", "total", "/src/App.tsx", "2:200:10:40");
    expect(before.originalModelPath).not.toBe(after.originalModelPath);
    expect(before.modifiedModelPath).not.toBe(after.modifiedModelPath);
  });
});

describe("git diff model paths", () => {
  it("key is stable for the same path", () => {
    expect(gitDiffKey("/src/App.tsx")).toBe(gitDiffKey("/src/App.tsx"));
  });

  it("model paths differ between original and modified", () => {
    const paths = gitDiffModelPaths("/src/App.tsx");
    expect(paths.originalModelPath).not.toBe(paths.modifiedModelPath);
  });

  it("model paths differ from cockpit diff paths", () => {
    const gitPaths = gitDiffModelPaths("/src/App.tsx");
    const cockpitPaths = cockpitDiffModelPaths("turn-1", 0, "/src/App.tsx");
    expect(gitPaths.originalModelPath).not.toBe(cockpitPaths.originalModelPath);
    expect(gitPaths.modifiedModelPath).not.toBe(cockpitPaths.modifiedModelPath);
  });
});
