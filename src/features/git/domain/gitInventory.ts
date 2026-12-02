import type { MultiRepoGitStatus } from "../../../shared/git";

export type GitStatusInventory = {
  statuses: MultiRepoGitStatus | null;
  phase: "unknown" | "loading" | "ready" | "failed";
  error: string | null;
};

export function projectGitChanges(statuses: MultiRepoGitStatus): MultiRepoGitStatus {
  return statuses.filter(
    (status) =>
      status.files.length > 0 ||
      (status.rootKind === "harness-control" &&
        ((status.aheadBy ?? 0) > 0 || (status.behindBy ?? 0) > 0)),
  );
}
