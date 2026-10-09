import { describe, expect, it } from "vitest";
import { recordedOpenPullRequests } from "../features/kanban/model/prDeliveryFeedback";
import type { KanbanRepository } from "../shared/kanban";

const repository: KanbanRepository = {
  name: "pivan",
  baseBranch: null,
  featureBranch: null,
  deployTarget: null,
  pullRequests: [
    {
      number: 42,
      url: "https://github.com/eye1/pivan/pull/42",
      state: "open",
      ci: "failed",
      taskLink: null,
    },
  ],
};

describe("recorded PR delivery projection", () => {
  it("deduplicates number and URL records, but not different repositories", () => {
    const pr = repository.pullRequests[0];
    const input = [
      { ...repository, pullRequests: [pr, { ...pr, number: null }] },
      { ...repository, name: "other" },
    ];
    const before = JSON.stringify(input);
    expect(recordedOpenPullRequests(input)).toEqual(["other/#42", "pivan/#42"]);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("keeps explicit open with missing identity visible rather than guessing from prose", () => {
    expect(
      recordedOpenPullRequests([
        {
          ...repository,
          pullRequests: [{ ...repository.pullRequests[0], number: null, url: null }],
        },
      ]),
    ).toEqual(["pivan/PR record 1 (identifier unavailable)"]);
  });
  it.each([null, "unknown", "draft", "closed", "merged"])(
    "never infers open from URL, failed CI or %s",
    (state) => {
      expect(
        recordedOpenPullRequests([
          { ...repository, pullRequests: [{ ...repository.pullRequests[0], state }] },
        ]),
      ).toEqual([]);
    },
  );
});
