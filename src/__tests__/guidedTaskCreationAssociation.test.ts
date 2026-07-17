import { describe, expect, it } from "vitest";
import {
  findGuidedTaskCreationEvidenceInActivity,
  validateGuidedTaskCreationEvidence,
} from "../lib/guidedTaskCreationAssociation";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { makePivanEpicWithTasks, makeTaskSummary, makeWorkspaceSummary } from "./factories";

const TASK_PATH = "/ws/epics/E0007-repohub-gui/T553-guided-session-association";
const task = makeTaskSummary({
  id: "T553",
  slug: "guided-session-association",
  path: TASK_PATH,
  taskCreationState: "creating",
});
const workspace = makeWorkspaceSummary({
  root: "/ws",
  epics: [makePivanEpicWithTasks([task], { id: "E0007", slug: "repohub-gui" })],
});
const command =
  'pivan-harness create-task-stub epics/E0007-repohub-gui guided-session-association --title "Guided session association" --json';
const safePreludeCommand = `set -euo pipefail\n${command}`;
const workspaceCdCommand = `cd "/ws" && ${command}`;
const stringifiedToolInput = JSON.stringify({ command });
const absoluteEpicCommand = command.replace(
  "epics/E0007-repohub-gui",
  '"/ws/epics/E0007-repohub-gui"',
);
const result = JSON.stringify({
  task_id: "T553",
  task_dir: TASK_PATH,
  version: "v1",
  version_dir: `${TASK_PATH}/v1`,
  commit: "a".repeat(40),
  push_status: "pushed",
  base_sha: "b".repeat(40),
});
const mixedResult = [
  "warning: leaving unrelated untracked paths uncommitted while publishing task stub:",
  "?? epics/E0007-repohub-gui/T554-unrelated/tmp/",
  "warning: leaving unrelated tracked paths unstaged while publishing task stub:",
  " M epics/E0007-repohub-gui/T554-unrelated/v1/trace.md",
  result,
].join("\n");
const wrappedResult = JSON.stringify({ stdout: `${result}\n`, stderr: "" });
const wrappedWarningResult = JSON.stringify({
  stdout: `${result}\n`,
  stderr: [
    "warning: leaving unrelated untracked paths uncommitted while publishing task stub:",
    "?? epics/E0007-repohub-gui/T554-unrelated/tmp/",
    "",
  ].join("\n"),
});
const currentHelperResult = JSON.stringify({
  attempts: [{ attempt: 1, commit: "a".repeat(40), result: "pushed", task_id: "T553" }],
  base_sha: "b".repeat(40),
  commit: "a".repeat(40),
  push_status: "pushed",
  task_dir: TASK_PATH,
  task_id: "T553",
  version: "v1",
  version_dir: `${TASK_PATH}/v1`,
});

function validate(
  overrides: Partial<Parameters<typeof validateGuidedTaskCreationEvidence>[0]> = {},
) {
  return validateGuidedTaskCreationEvidence({
    workspace,
    toolName: "bash",
    toolInput: { command },
    resultContent: result,
    isError: false,
    ...overrides,
  });
}

describe("validateGuidedTaskCreationEvidence", () => {
  it("accepts pure JSON, canonical warning-prefixed terminal JSON, and captured guided shell shapes", () => {
    for (const [toolInput, resultContent] of [
      [{ command }, result],
      [{ command }, mixedResult],
      [{ command: safePreludeCommand }, result],
      [{ command: workspaceCdCommand }, currentHelperResult],
      [{ command: absoluteEpicCommand }, mixedResult],
      [stringifiedToolInput, result],
      [{ command }, wrappedResult],
      [{ command }, wrappedWarningResult],
    ] as const) {
      expect(validate({ toolInput, resultContent })).toMatchObject({
        task,
        taskPath: TASK_PATH,
        taskId: "T553",
        commit: "a".repeat(40),
      });
    }
  });

  it("accepts qualified bash tool names from current Pi RPC providers", () => {
    expect(validate({ toolName: "functions.bash", toolInput: stringifiedToolInput })).toMatchObject(
      {
        taskPath: TASK_PATH,
        taskId: "T553",
      },
    );
  });

  it("accepts the T615 safe-prelude absolute-epic helper output with tracked-warning prefix", () => {
    const t615Path = "/ws/epics/E0007-repohub-gui/T615-current-webcontent-memory-bucket-rca-fix";
    const t615Task = makeTaskSummary({
      id: "T615",
      slug: "current-webcontent-memory-bucket-rca-fix",
      path: t615Path,
      taskCreationState: "creating",
    });
    const t615Workspace = makeWorkspaceSummary({
      root: "/ws",
      epics: [makePivanEpicWithTasks([t615Task], { id: "E0007", slug: "repohub-gui" })],
    });
    const t615Command =
      'set -euo pipefail\npivan-harness create-task-stub "/ws/epics/E0007-repohub-gui" "current-webcontent-memory-bucket-rca-fix" --title "Profile current WebContent memory and fix if proven" --json';
    const t615Result = [
      "warning: leaving unrelated tracked paths unstaged while publishing task stub:",
      " M epics/E0007-repohub-gui/T613-new-ai-session-dialog-epic-under-task-type/v1/plan.md",
      JSON.stringify({
        attempts: [{ attempt: 1, commit: "c".repeat(40), result: "pushed", task_id: "T615" }],
        base_sha: "d".repeat(40),
        commit: "c".repeat(40),
        push_status: "pushed",
        task_dir: t615Path,
        task_id: "T615",
        version: "v1",
        version_dir: `${t615Path}/v1`,
      }),
    ].join("\n");

    expect(
      validateGuidedTaskCreationEvidence({
        workspace: t615Workspace,
        toolName: "bash",
        toolInput: { command: t615Command },
        resultContent: t615Result,
        isError: false,
      }),
    ).toMatchObject({ task: t615Task, taskPath: t615Path, taskId: "T615", commit: "c".repeat(40) });
  });

  it.each([
    ["failed tool", { isError: true }],
    ["arbitrary tool", { toolName: "read" }],
    [
      "non-canonical helper path",
      { toolInput: { command: command.replace("pivan-harness", "tmp/pivan-harness") } },
    ],
    ["chained shell command", { toolInput: { command: `${command} && echo ok` } }],
    [
      "workspace cd outside the workspace",
      { toolInput: { command: workspaceCdCommand.replace('"/ws"', '"/tmp"') } },
    ],
    ["missing json flag", { toolInput: { command: command.replace(" --json", "") } }],
    ["unsafe multiline prelude", { toolInput: { command: `echo nope\n${command}` } }],
    [
      "extra command after safe prelude",
      { toolInput: { command: `${safePreludeCommand}\necho done` } },
    ],
    [
      "absolute epic path outside the workspace",
      { toolInput: { command: absoluteEpicCommand.replace("/ws/epics", "/tmp/epics") } },
    ],
    ["malformed result", { resultContent: "not json" }],
    ["arbitrary prefix", { resultContent: `helper succeeded\n${result}` }],
    [
      "wrapped arbitrary stderr",
      { resultContent: JSON.stringify({ stdout: result, stderr: "helper succeeded" }) },
    ],
    ["multiple result candidates", { resultContent: `${result}\n${result}` }],
    ["non-empty trailing output", { resultContent: `${mixedResult}\ndone` }],
    ["failed publication", { resultContent: result.replace('"pushed"', '"failed"') }],
    ["mismatched task id", { resultContent: result.replace('"T553"', '"T554"') }],
    [
      "out-of-workspace path",
      { resultContent: result.split(TASK_PATH).join(`/tmp/${task.id}-${task.slug}`) },
    ],
  ])("rejects %s", (_label, overrides) => {
    expect(validate(overrides)).toBeNull();
  });

  it("rejects a task-shaped result that is not present exactly once in the refreshed workspace", () => {
    expect(validate({ workspace: makeWorkspaceSummary({ root: "/ws", epics: [] }) })).toBeNull();
    expect(
      validate({
        workspace: makeWorkspaceSummary({
          root: "/ws",
          epics: [
            makePivanEpicWithTasks([task], { id: "E0007", slug: "repohub-gui" }),
            makePivanEpicWithTasks([task], { id: "E0008", slug: "duplicate" }),
          ],
        }),
      }),
    ).toBeNull();
  });
});

describe("findGuidedTaskCreationEvidenceInActivity", () => {
  it("correlates persisted invocation and result entries by tool-use id", () => {
    const entries: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "stub-1", name: "bash", input: { command }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "stub-1",
        toolName: "bash",
        content: mixedResult,
        isError: false,
        ts: 2,
      },
    ];
    expect(findGuidedTaskCreationEvidenceInActivity({ workspace, entries })?.taskPath).toBe(
      TASK_PATH,
    );
  });

  it("does not infer from unrelated task references or uncorrelated task-shaped output", () => {
    const entries: PiRpcActivityEntry[] = [
      { type: "text", delta: `See ${TASK_PATH}`, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "missing-call",
        content: result,
        isError: false,
        ts: 2,
      },
    ];
    expect(findGuidedTaskCreationEvidenceInActivity({ workspace, entries })).toBeNull();
  });
});
