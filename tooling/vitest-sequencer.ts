import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

// Approximate body seconds from Linux runs 39444003409 (ddc3c52e) and
// 39453097185 (8434f594). Only outliers need hints; stale/missing hints affect
// balance, never enrollment or results.
const bodySeconds: Record<string, number> = {
  "disposableDevLauncher.test.ts": 39,
  "EditorArea.test.tsx": 6,
  "KanbanBoardPane.test.tsx": 5.25,
  "TaskResources.component.test.tsx": 4,
  "WorkspaceSetupWizard.test.tsx": 4,
  "frontendFeatureBoundaries.test.ts": 4,
  "prerequisitePackagingScripts.test.ts": 4.75,
  "taskHelperScripts.test.ts": 4.25,
  "eslintArchitectureRules.test.ts": 3,
  "eslintArchitectureBoundaries.test.ts": 2.5,
  "TaskCockpitPane.component.test.tsx": 4.25,
  "KanbanTaskDetailContent.test.tsx": 2.5,
  "usePiAuthDialogController.test.tsx": 2.5,
  "appComposition.test.tsx": 2,
  "mermaidRenderer.integration.test.ts": 2,
  "frontendTestScheduling.test.ts": 12,
  "frontendCompositionGraph.test.ts": 1.1,
};

export function estimatedSeconds(file: string, project: string): number {
  const name = file.split("/").pop()!;
  // Environment/setup/import work matters even for millisecond test bodies.
  return (project === "node" ? 0.1 : 1) + (bodySeconds[name] ?? (project === "node" ? 0.05 : 0.15));
}

export default class FrontendSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, shard } = this.ctx.config;
    if (!shard) return files;
    const batches = Array.from({ length: shard.count }, () => ({
      files: [] as TestSpecification[],
      seconds: 0,
    }));
    const weighted = files.map((spec) => ({
      spec,
      key: `${relative(root, spec.moduleId).split("\\").join("/")}:${spec.project.name}`,
      seconds: estimatedSeconds(spec.moduleId.split("\\").join("/"), spec.project.name),
    }));
    weighted.sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const entry of weighted) {
      const batch = batches.reduce((best, candidate) =>
        candidate.seconds < best.seconds ||
        (candidate.seconds === best.seconds && candidate.files.length < best.files.length)
          ? candidate
          : best,
      );
      batch.files.push(entry.spec);
      batch.seconds += entry.seconds;
    }
    return batches[shard.index - 1].files;
  }
  // Inherit Vitest's failed/unknown/longest-first sorting and timing-only cache.
}
