import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020.js";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { makeKanbanMetadata } from "./factories/index";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import { presentPrCiTime } from "../features/kanban/model/prCiTime";
import type { KanbanCiTime, KanbanCiTimeRun, KanbanMetadata } from "../shared/kanban";
import chainWire from "../../tools/pivan-harness/tests/fixtures/task-chain-v1.json";
import extensionWire from "../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json";
import invalidWire from "../../tools/pivan-harness/tests/fixtures/kanban-v1-invalid.json";
import profileWire from "../../tools/pivan-harness/tests/fixtures/kanban-v1-profiles.json";
import schema from "../../src-tauri/harness-skills/.agents/skills/task/kanban.schema.json";
import {
  updateKanbanPlanningSessionCostContent,
  updateKanbanSchedulerSessionCostContent,
} from "../features/kanban/model/kanbanMetadataWriter";

function validate(value: unknown) {
  return stringifyKanbanMetadata(value as Parameters<typeof stringifyKanbanMetadata>[0]);
}

type WireMutation = { pointer: string; remove?: boolean; value?: unknown };

function mutateWire(
  { pointer, remove, value }: WireMutation,
  target = structuredClone(extensionWire),
) {
  const parts = pointer.slice(1).split("/");
  const key = parts.pop()!;
  let parent: Record<string, unknown> = target;
  for (const part of parts) parent = parent[part] as Record<string, unknown>;
  if (remove) {
    expect(Object.prototype.hasOwnProperty.call(parent, key), pointer).toBe(true);
    delete parent[key];
  } else {
    parent[key] = value;
  }
  return target;
}

const validatePublishedSchema = new Ajv2020({ allErrors: true, ownProperties: true }).compile(
  schema,
);

function expectPublishedSchemaRefusal(value: unknown, pointer: string) {
  expect(validatePublishedSchema(value)).toBe(false);
  const paths = validatePublishedSchema.errors?.map(({ keyword, instancePath, params }) =>
    keyword === "required" ? `${instancePath}/${params.missingProperty}` : instancePath,
  );
  expect(
    paths?.some((path) => path === pointer || path.startsWith(`${pointer}/`)),
    JSON.stringify(paths),
  ).toBe(true);
}

const repositories = [
  {
    name: "repohub-gui",
    baseBranch: "main",
    featureBranch: "e0007-t0542",
    deployTarget: null,
    pullRequests: [
      {
        number: 410,
        url: "https://github.com/example-org/repohub-gui/pull/410",
        state: "open",
        ci: "pending",
        taskLink: "epics/E0007/T0542/checklist.md",
      },
      {
        number: 411,
        url: "https://github.com/example-org/repohub-gui/pull/411",
        state: "merged",
        ci: "passed",
        taskLink: null,
      },
    ],
  },
  {
    name: "pivan-workspace",
    baseBranch: "main",
    featureBranch: "task/t0542",
    deployTarget: null,
    pullRequests: [],
  },
];

const ciTimeRun: KanbanCiTimeRun = {
  runId: 51846659393,
  attempt: 1,
  workflow: "CI",
  headSha: "a".repeat(40),
  conclusion: "success",
  requestedAt: "2026-12-25T20:54:45Z",
  completedAt: "2026-12-25T20:59:27Z",
  runners: [{ runner: "ubuntu-latest", seconds: 1065 }],
};

const ciTime: KanbanCiTime = {
  mergeCommit: "b".repeat(40),
  measuredAt: "2026-12-25T21:00:26Z",
  headRepository: "fork/pivan",
  runs: [ciTimeRun],
};

it.each<[string, KanbanCiTime | undefined]>([
  ["old record", undefined],
  ["no runs", { ...ciTime, runs: [] }],
  ["record with a run", ciTime],
])("keeps timing metadata for %s without changing the PR", (_, value) => {
  const pr = { ...repositories[0].pullRequests[1], ...(value ? { ciTime: value } : {}) };
  const original = makeKanbanMetadata({
    repositories: [{ ...repositories[0], pullRequests: [pr] }],
  });
  const wire: unknown = JSON.parse(validate(original));
  expect(validatePublishedSchema(wire)).toBe(true);
  const parsed = parseKanbanJsonContent(JSON.stringify(wire));
  expect(parsed?.repositories[0].pullRequests[0]).toEqual(pr);
  expect(
    buildKanbanBranchPrSnapshot(parsed, null).repositoryRecords[0].pullRequests[0].ciTime,
  ).toEqual(value);
});

it("distinguishes minutes used from slowest result and does not treat cancellation as a result", () => {
  const rerun = {
    ...ciTimeRun,
    attempt: 2,
    conclusion: "failure",
    requestedAt: "2026-12-25T21:00:00Z",
    completedAt: "2026-12-25T21:05:12Z",
    runners: [{ runner: "ubuntu-latest", seconds: 125 }],
  };
  const cancelled = {
    ...ciTimeRun,
    runId: 99,
    conclusion: "cancelled",
    requestedAt: "2026-12-25T21:07:00Z",
    completedAt: "2026-12-25T21:27:00Z",
    runners: [{ runner: "self-hosted", seconds: 3 }],
  };
  expect(presentPrCiTime(ciTime).summary).toBe(
    "CI time · 1 run · 17.8 min used · result after 4.7 min",
  );
  const { rows, summary } = presentPrCiTime({ ...ciTime, runs: [cancelled, rerun, ciTimeRun] });
  expect(summary).toBe("CI time · 3 runs · 19.9 min used · slowest result after 5.2 min");
  expect(rows.map(({ conclusion, result }) => [conclusion, result])).toEqual([
    ["success", "result after 4.7 min"],
    ["failure", "result after 5.2 min"],
    ["cancelled", null],
  ]);
  expect(rows[1].href).toBe(
    `https://github.com/fork/pivan/actions/runs/${ciTimeRun.runId}/attempts/2`,
  );
});

it("does not project unusable optional timing as a known zero", () => {
  const pr = { ...repositories[0].pullRequests[1], ciTime: { ...ciTime, headRepository: "../.." } };
  const parsed = parseKanbanJsonContent(
    JSON.stringify(
      makeKanbanMetadata({
        repositories: [{ ...repositories[0], pullRequests: [pr] }],
      }),
    ),
  );
  const view = buildKanbanBranchPrSnapshot(parsed, null).repositoryRecords[0].pullRequests[0];
  expect(view.href).toBe(pr.url);
  expect(view.ciTime).toBeUndefined();
});

describe("published Kanban v1 structural schema (Draft 2020-12)", () => {
  it("accepts the shared writer shapes and opaque extensions", () => {
    expect(
      validatePublishedSchema(extensionWire),
      JSON.stringify(validatePublishedSchema.errors),
    ).toBe(true);
  });

  it.each(invalidWire)("checks structural boundary $pointer", (mutation) => {
    const value = mutateWire(mutation);
    if (mutation.schemaAccepts) {
      expect(validatePublishedSchema(value), mutation.schemaAccepts).toBe(true);
    } else {
      expectPublishedSchemaRefusal(value, mutation.pointer);
    }
  });

  it.each(profileWire)("checks canonical output: $name", (testCase) => {
    const value = mutateWire(testCase);
    if (testCase.schemaRejects) {
      expectPublishedSchemaRefusal(value, testCase.pointer);
    } else {
      expect(validatePublishedSchema(value), JSON.stringify(validatePublishedSchema.errors)).toBe(
        true,
      );
    }
  });
});

describe("kanban JSON schema v1", () => {
  it.each([undefined, null, "fixture/model.v2+(preview)/variant:latest"])(
    "preserves optional planner identity %s through ordinary cost enrichment",
    (plannerModel) => {
      const metadata = makeKanbanMetadata({ plannerModel });
      const updated = updateKanbanPlanningSessionCostContent({
        existingKanbanContent: validate(metadata),
        cost: 0.25,
        timestamp: "2026-11-02T10:00:00Z",
      });
      expect(parseKanbanJsonContent(updated)?.plannerModel).toBe(plannerModel);
    },
  );
  it.each([undefined, null, "2.7.0-preview+build"])(
    "preserves optional version strings %s through cost enrichment",
    (version) => {
      const metadata = makeKanbanMetadata({
        createdWithPivanVersion: version,
        firstImplementationPivanVersion: version,
      });
      const content = validate(metadata);
      const updated = updateKanbanPlanningSessionCostContent({
        existingKanbanContent: content,
        cost: 0.25,
        timestamp: "2026-11-02T10:00:00Z",
      });
      const parsed = parseKanbanJsonContent(updated);
      expect(parsed?.createdWithPivanVersion).toBe(version);
      expect(parsed?.firstImplementationPivanVersion).toBe(version);
    },
  );
  it.each(["createdWithPivanVersion", "firstImplementationPivanVersion"])(
    "rejects malformed known %s",
    (key) => {
      for (const value of [3, false, [], {}])
        expect(() => validate({ ...makeKanbanMetadata(), [key]: value })).toThrow(key);
    },
  );
  it.each([
    null,
    { kind: "accepted-unmerged" as const, reason: "Keep open for separate review", future: 3 },
  ])(
    "round-trips supported delivery disposition %j through ordinary cost writes",
    (deliveryDisposition) => {
      const metadata = makeKanbanMetadata({
        repositories: [
          {
            ...repositories[0],
            pullRequests: [{ ...repositories[0].pullRequests[0], deliveryDisposition }],
          },
        ],
      });
      const content = validate(metadata);
      expect(parseKanbanJsonContent(content)?.repositories).toEqual(metadata.repositories);
      const updated = updateKanbanPlanningSessionCostContent({
        existingKanbanContent: content,
        cost: 0.5,
        timestamp: "2026-10-09T09:00:00Z",
      });
      expect(parseKanbanJsonContent(updated!)?.repositories).toEqual(metadata.repositories);
    },
  );
  it("round-trips a recorded change-size breakdown and ignores a malformed one", () => {
    const changeSize = {
      schemaVersion: 1,
      baseCommit: "a".repeat(40),
      mergeCommit: "b".repeat(40),
      rulesSource: "default",
      rulesVersion: "default-1",
      fallback: { used: false, reason: null },
      truncated: false,
      totals: {
        headline: { files: 1, linesAdded: 3, linesRemoved: 1, charsAdded: 20, charsRemoved: 5 },
        all: { files: 2, linesAdded: 4, linesRemoved: 1, charsAdded: 30, charsRemoved: 5 },
      },
      categories: [
        {
          id: "production",
          label: "Production code",
          headline: true,
          files: 1,
          linesAdded: 3,
          linesRemoved: 1,
          charsAdded: 20,
          charsRemoved: 5,
          languages: [
            {
              language: "Rust",
              files: 1,
              linesAdded: 3,
              linesRemoved: 1,
              charsAdded: 20,
              charsRemoved: 5,
            },
          ],
        },
      ],
      renameCount: 0,
      binaryFiles: 0,
      measuredAt: "2026-12-10T12:00:00Z",
    };
    const withRecord = (value: unknown) =>
      makeKanbanMetadata({
        repositories: [
          {
            ...repositories[0],
            pullRequests: [{ ...repositories[0].pullRequests[0], changeSize: value as never }],
          },
        ],
      });
    const parsed = parseKanbanJsonContent(validate(withRecord(changeSize)));
    expect(parsed?.repositories[0].pullRequests[0].changeSize).toEqual(changeSize);
    const broken = parseKanbanJsonContent(
      validate(withRecord({ ...changeSize, totals: { headline: null } })),
    );
    expect(broken?.repositories[0].pullRequests[0].changeSize).toBeUndefined();
    const unknownVersion = parseKanbanJsonContent(
      validate(withRecord({ ...changeSize, schemaVersion: 9 })),
    );
    expect(unknownVersion?.repositories[0].pullRequests[0].changeSize).toBeUndefined();
  });
  it.each([
    {},
    [],
    "accepted-unmerged",
    { kind: "other", reason: "why" },
    { kind: "accepted-unmerged", reason: " " },
    { kind: "accepted-unmerged", reason: 4 },
  ])("rejects malformed known delivery disposition %j", (deliveryDisposition) => {
    expect(() =>
      validate({
        ...makeKanbanMetadata(),
        repositories: [
          {
            ...repositories[0],
            pullRequests: [{ ...repositories[0].pullRequests[0], deliveryDisposition }],
          },
        ],
      }),
    ).toThrow(/deliveryDisposition/);
  });
  it.each([null, "2026-09-21T10:00:00Z", "2026-09-21T12:00:00+02:00"])(
    "preserves the optional canonical start %s",
    (implementationStartedAt) => {
      const metadata = makeKanbanMetadata({ implementationStartedAt });
      expect(parseKanbanJsonContent(validate(metadata))?.implementationStartedAt).toBe(
        implementationStartedAt,
      );
      expect(
        parseKanbanJsonContent(validate(makeKanbanMetadata()))?.implementationStartedAt,
      ).toBeUndefined();
    },
  );

  it.each(["2026-02-30T10:00:00Z", "2026-09-21", "2026-09-21T10:00:00", 5])(
    "rejects invalid canonical start %s",
    (implementationStartedAt) => {
      expect(() => validate({ ...makeKanbanMetadata(), implementationStartedAt })).toThrow();
    },
  );

  it.each(chainWire.valid)("preserves declared successor %s", (successor) => {
    const metadata = makeKanbanMetadata({ successor });
    expect(parseKanbanJsonContent(stringifyKanbanMetadata(metadata))).toEqual(metadata);
  });
  it.each(chainWire.invalid)("rejects malformed successor %j", (successor) => {
    expect(() => validate({ ...makeKanbanMetadata(), successor })).toThrow(/successor/);
  });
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

  it("accepts optional task-linked remote CI requests and bounded run history", () => {
    const metadata = makeKanbanMetadata({
      remoteCi: {
        activeRequests: [
          {
            requestId: "E0007-T0679-repohub-gui-feature-abc123",
            epicId: "E0007",
            epicPath: "epics/E0007-repohub-gui",
            taskId: "T0679",
            taskPath: "epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene",
            repository: { label: "repohub-gui", owner: "example-org", name: "repohub-gui" },
            kind: "feature",
            workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
            requiredChecks: ["Lint / Format / TS Build"],
            targetBranch: "t0679-async-task-linked-remote-ci-hygiene",
            targetRef: "refs/heads/t0679-async-task-linked-remote-ci-hygiene",
            requiredSha: "abc123",
            pullRequest: {
              number: 679,
              url: "https://github.com/example-org/repohub-gui/pull/679",
            },
            registeredAt: "2026-07-22T11:00:00Z",
            state: "merge-pending",
            lastObservation: null,
          },
        ],
        runHistory: [
          {
            runId: 12345,
            attempt: 1,
            runUrl: "https://github.com/example-org/repohub-gui/actions/runs/12345",
            repository: { label: "repohub-gui", owner: "example-org", name: "repohub-gui" },
            workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: null },
            branch: "main",
            headSha: "def456",
            status: "completed",
            conclusion: "success",
            observedAt: "2026-07-22T11:05:00Z",
            requestIds: ["E0007-T0679-repohub-gui-feature-abc123"],
            epicId: "E0007",
            taskId: "T0679",
            checks: [
              {
                name: "Lint / Format / TS Build",
                status: "completed",
                conclusion: "success",
                detailsUrl: "https://example.test/check",
              },
            ],
          },
        ],
      },
    });

    const rendered = stringifyKanbanMetadata(metadata);
    const parsedRequest = parseKanbanJsonContent(rendered)?.remoteCi?.activeRequests[0];
    expect(parsedRequest?.requestId).toBe("E0007-T0679-repohub-gui-feature-abc123");
    expect(parsedRequest?.state).toBe("merge-pending");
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

  it("rejects incomplete legacy shapes, but retains unknown canonical fields", () => {
    expect(parseKanbanJsonContent(JSON.stringify({ currentLane: "Coding", repos: [] }))).toBeNull();
    const unknown = { ...makeKanbanMetadata(), unexpected: true };
    expect(JSON.parse(validate(unknown))).toEqual(unknown);
  });

  it("round-trips every shared opaque boundary without interpreting controls", () => {
    const expected = structuredClone(extensionWire);
    const content = validate(extensionWire);
    expect(JSON.parse(content)).toEqual(expected);
    expect(parseKanbanJsonContent(content)?.scheduler?.stopRequested).toBe(true);
    expect(parseKanbanJsonContent(content)?.hitlGates?.reviewPr).toBe(true);
    expect({}).not.toHaveProperty("polluted");
  });

  it.each(invalidWire)("refuses invalid known field $pointer with extras", (mutation) => {
    const value = mutateWire(mutation);
    expect(() => validate(value)).toThrow();
    expect(parseKanbanJsonContent(JSON.stringify(value))).toBeNull();
  });

  it.each(profileWire)("applies the app projection: $name", (testCase) => {
    const value = mutateWire(testCase);
    if (testCase.localCheckWarning) {
      expect(() => validate(value)).toThrow(testCase.localCheckWarning);
      expect(parseKanbanJsonContent(JSON.stringify(value))).toBeNull();
      return;
    }
    const expected = structuredClone(value);
    if (testCase.typescriptOmits) {
      mutateWire({ pointer: testCase.typescriptOmits, remove: true }, expected);
    }
    expect(parseKanbanJsonContent(JSON.stringify(value))).toEqual(expected);
    expect(JSON.parse(validate(value))).toEqual(expected);
  });

  it.each(profileWire.filter((testCase) => testCase.typescriptOmits))(
    "keeps native-scanned PR evidence visible: $name",
    (testCase) => {
      const metadata = mutateWire(testCase) as KanbanMetadata;
      const [acknowledged, measured] = buildKanbanBranchPrSnapshot(metadata, null)
        .repositoryRecords[0].pullRequests;
      expect(acknowledged).toMatchObject({ numberLabel: "#1", ciLabel: "failed" });
      expect(measured).toMatchObject({ numberLabel: "#2", stateLabel: "merged", changeSize: null });
    },
  );

  it("retains extensions and adverse facts through matching cost writes and refusals", () => {
    const content = JSON.stringify(extensionWire);
    const scheduled = updateKanbanSchedulerSessionCostContent({
      existingKanbanContent: content,
      cost: 2,
      runId: "extension-run",
      rpcSessionId: "rpc-extension",
    });
    const expected = JSON.parse(validate(extensionWire));
    expected.scheduler.sessionCostUsd = 2;
    expect(JSON.parse(scheduled)).toEqual(expected);
    const planned = updateKanbanPlanningSessionCostContent({
      existingKanbanContent: scheduled,
      cost: 3,
      timestamp: "2026-10-09T00:00:00Z",
    });
    expected.planningSessionCostUsd = 3;
    expect(JSON.parse(planned!)).toEqual(expected);
    expect(
      updateKanbanSchedulerSessionCostContent({
        existingKanbanContent: content,
        cost: 2,
        runId: "foreign",
        rpcSessionId: "rpc-extension",
      }),
    ).toBe(content);
    expect(
      updateKanbanSchedulerSessionCostContent({
        existingKanbanContent: content,
        cost: 2,
        runId: "extension-run",
        rpcSessionId: "foreign",
      }),
    ).toBe(content);
  });

  it("never accepts inherited required keys or controls", () => {
    const own = { ...makeKanbanMetadata() };
    const { ownerSession, ...missingOwner } = own;
    expect(() => validate(Object.assign(Object.create({ ownerSession }), missingOwner))).toThrow();

    const value = structuredClone(extensionWire);
    const request = value.remoteCi.activeRequests[1];
    const { version, ...missingVersion } = request.enrollmentIdentity!;
    request.enrollmentIdentity = Object.assign(Object.create({ version }), missingVersion);
    expect(() => validate(value)).toThrow(/enrollmentIdentity.*version/);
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
