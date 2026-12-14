import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const bodySeconds: Record<string, number> = {
  "TaskResources.component.test.tsx": 17.74,
  "EditorArea.test.tsx": 8.36,
  "prerequisitePackagingScripts.repo.test.ts": 8.11,
  "devLauncher.repo.test.ts": 7.31,
  "frontendTestScheduling.repo.test.ts": 6.84,
  "taskGitComparisons.test.tsx": 4.18,
  "taskGitReviewContinuity.test.tsx": 4.15,
  "KanbanBoardPane.test.tsx": 4.12,
  "KanbanTaskDetailContent.test.tsx": 3.7,
  "taskHelperScripts.repo.test.ts": 3.69,
  "KanbanConnectedIdle.test.tsx": 2.97,
  "TaskCockpitPane.component.test.tsx": 2.93,
  "PiSessionPanel.test.tsx": 2.91,
  "eslintArchitectureRules.repo.test.ts": 2.63,
  "TaskCockpitAvailability.test.tsx": 2.4,
  "usePiAuthDialogController.test.tsx": 2.39,
  "PiHarnessPanel.test.tsx": 2.34,
  "eslintArchitectureBoundaries.repo.test.ts": 2.17,
  "appComposition.test.tsx": 1.63,
};

export function estimatedSeconds(file: string, project: string): number {
  const name = file.split("/").pop()!;
  return (
    (project === "node" ? 0.1 : 0.6) + (bodySeconds[name] ?? (project === "node" ? 0.05 : 0.15))
  );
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
}
