import type { KanbanRepository } from "../../../shared/kanban";

/** Recorded facts only; acknowledgement never hides unfinished delivery. */
export function recordedOpenPullRequests(repositories: KanbanRepository[]): string[] {
  const identities = new Map<string, string>();
  for (const repository of repositories) {
    repository.pullRequests.forEach((pr, index) => {
      if (pr.state?.toLowerCase() !== "open") return;
      const number = pr.number ?? pr.url?.match(/\/pull\/(\d+)$/)?.[1];
      const identity = number
        ? `${repository.name}/#${number}`
        : (pr.url ?? `${repository.name}/PR record ${index + 1} (identifier unavailable)`);
      const key = JSON.stringify([repository.name, String(number ?? pr.url ?? index)]);
      identities.set(key, identity);
    });
  }
  return [...identities.values()].sort();
}
