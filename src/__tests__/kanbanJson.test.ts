import { describe, expect, it } from "vitest";
import { parseKanbanJsonContent, stringifyKanbanMetadata } from "../lib/kanbanJson";
import { makeKanbanMetadata } from "./factories";

function validate(value: unknown) {
  return stringifyKanbanMetadata(value as Parameters<typeof stringifyKanbanMetadata>[0]);
}

const repositories = [
  {
    name: "repohub-gui",
    baseBranch: "main",
    featureBranch: "e0007-t542",
    deployTarget: null,
    pullRequests: [
      {
        number: 410,
        url: "https://github.com/spletnik/repohub-gui/pull/410",
        state: "open",
        ci: "pending",
        taskLink: "epics/E0007/T542/checklist.md",
      },
      {
        number: 411,
        url: "https://github.com/spletnik/repohub-gui/pull/411",
        state: "merged",
        ci: "passed",
        taskLink: null,
      },
    ],
  },
  {
    name: "pivan-workspace",
    baseBranch: "main",
    featureBranch: "task/t542",
    deployTarget: null,
    pullRequests: [],
  },
];

describe("kanban JSON schema v1", () => {
  it("round-trips nested multi-repository and multi-PR records", () => {
    const metadata = makeKanbanMetadata({ repositories });
    const rendered = stringifyKanbanMetadata(metadata);
    expect(parseKanbanJsonContent(rendered)).toEqual(metadata);
  });

  it("accepts phase transition entries without discarding multi-repository PR metadata", () => {
    const metadata = makeKanbanMetadata({
      currentLane: "Done",
      substate: "Complete",
      repositories,
      transitions: [
        {
          at: "2026-07-20T11:19:12Z",
          phase: "review-pr",
          fromLane: null,
          toLane: null,
          reason: null,
          evidence: "Opened PRs for both repositories.",
          nextAction: "Watch PR checks.",
        },
      ],
    });

    expect(parseKanbanJsonContent(JSON.stringify(metadata))?.repositories).toEqual(repositories);
    expect(parseKanbanJsonContent(JSON.stringify(metadata))?.transitions[0]).toMatchObject({
      phase: "review-pr",
      evidence: "Opened PRs for both repositories.",
      nextAction: "Watch PR checks.",
    });
  });

  it("normalizes old two-field HITL metadata to deploy/release false", () => {
    const metadata = makeKanbanMetadata({
      hitlGates: { qaManualSmoke: false, reviewPr: true },
    });
    const parsed = parseKanbanJsonContent(JSON.stringify(metadata));

    expect(parsed?.hitlGates).toEqual({
      qaManualSmoke: false,
      reviewPr: true,
      deployRelease: false,
    });
  });

  it("rejects legacy singular fields and unknown canonical fields", () => {
    expect(parseKanbanJsonContent(JSON.stringify({ currentLane: "Coding", repos: [] }))).toBeNull();
    const unknown = { ...makeKanbanMetadata(), unexpected: true };
    expect(() => validate(unknown)).toThrow(/extra: unexpected/);
  });

  it("rejects prose sentinels and malformed typed values", () => {
    expect(() =>
      validate(
        makeKanbanMetadata({
          repositories: [{ ...repositories[0], baseBranch: "pending" }],
        }),
      ),
    ).toThrow(/must use null/);
    expect(() =>
      validate({
        ...makeKanbanMetadata(),
        lastUpdated: "2026-07-10 10:00",
      }),
    ).toThrow(/ISO-8601/);
    expect(() =>
      validate(
        makeKanbanMetadata({
          repositories: [
            {
              ...repositories[0],
              pullRequests: [{ ...repositories[0].pullRequests[0], number: -1 }],
            },
          ],
        }),
      ),
    ).toThrow(/positive integer/);
  });
});
