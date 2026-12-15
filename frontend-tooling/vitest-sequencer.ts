import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

export const bodySeconds: Readonly<Record<string, number>> = {
  "src/__tests__/AppSettingsModal.test.tsx": 4.19,
  "src/__tests__/KanbanConnectedIdle.test.tsx": 7.6,
  "src/__tests__/KanbanTaskDetailContent.ui.test.tsx": 2.73,
  "src/__tests__/KanbanTaskDetailEvidence.test.tsx": 3.21,
  "src/__tests__/KanbanVelocityDialog.test.tsx": 4.07,
  "src/__tests__/NewPiSessionEpicMemory.ui.test.tsx": 3.81,
  "src/__tests__/NewPiSessionResumeAvailability.ui.test.tsx": 5.06,
  "src/__tests__/PiSessionPanel.ui.test.tsx": 2.69,
  "src/__tests__/RecordedSessionResume.test.tsx": 6.64,
  "src/__tests__/SchedulerDialog.test.tsx": 2.7,
  "src/__tests__/SourcesTreeStability.test.tsx": 2.7,
  "src/__tests__/TaskResources.component.test.tsx": 8.02,
  "src/__tests__/WorkspaceSetupWizard.test.tsx": 3.44,
  "src/__tests__/appComposition.journey.test.tsx": 1.7,
  "src/__tests__/demoSceneScript.repo.test.ts": 4.39,
  "src/__tests__/devLauncher.repo.test.ts": 15.36,
  "src/__tests__/eslintArchitectureBoundaries.repo.test.ts": 3.02,
  "src/__tests__/eslintArchitectureRules.repo.test.ts": 4.48,
  "src/__tests__/frontendFeatureBoundaries.repo.test.ts": 2.76,
  "src/__tests__/frontendRecoveryProvider.test.tsx": 3.13,
  "src/__tests__/frontendTestScheduling.repo.test.ts": 14.86,
  "src/__tests__/kanbanDetailNavigation.test.tsx": 2.56,
  "src/__tests__/prerequisitePackagingScripts.repo.test.ts": 11.65,
  "src/__tests__/taskGitComparisons.test.tsx": 10.92,
  "src/__tests__/taskGitInventory.test.tsx": 6.72,
  "src/__tests__/taskGitReviewContinuity.test.tsx": 7.53,
  "src/__tests__/taskHelperScripts.repo.test.ts": 5.94,
};

export function estimatedSeconds(file: string, project: string): number {
  return (
    (project === "node" ? 0.1 : 0.6) + (bodySeconds[file] ?? (project === "node" ? 0.025 : 0.45))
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
    const weighted = files.map((spec) => {
      const file = relative(root, spec.moduleId).split("\\").join("/");
      return {
        spec,
        key: `${file}:${spec.project.name}`,
        seconds: estimatedSeconds(file, spec.project.name),
      };
    });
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
