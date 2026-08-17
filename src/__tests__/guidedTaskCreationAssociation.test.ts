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
  version: null,
  version_dir: `${TASK_PATH}/v1`,
  commit: "a".repeat(40),
  push_status: "pushed",
  base_sha: "b".repeat(40),
});
const mixedResult = [
  "warning: leaving unrelated untracked paths uncommitted while publishing task stub:",
  "?? epics/E0007-repohub-gui/T554-unrelated/tmp/",
  "warning: leaving unrelated tracked paths unstaged while publishing task stub:",
  " M epics/E0007-repohub-gui/T554-unrelated/trace.md",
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
  version: null,
  version_dir: `${TASK_PATH}/v1`,
});

interface StubFixture {
  id: string;
  slug: string;
  title: string;
  command: string;
  root?: string;
}

function stubResult(id: string, slug: string, root = "/ws", commit = "e".repeat(40)) {
  const taskPath = `${root}/epics/E0007-repohub-gui/${id}-${slug}`;
  return JSON.stringify({
    attempts: [{ attempt: 1, commit, result: "pushed", task_id: id }],
    base_sha: "f".repeat(40),
    commit,
    push_status: "pushed",
    task_dir: taskPath,
    task_id: id,
    version: null,
    version_dir: `${taskPath}/v1`,
  });
}

function workspaceForFixtures(fixtures: StubFixture[], root = "/ws") {
  return makeWorkspaceSummary({
    root,
    epics: [
      makePivanEpicWithTasks(
        fixtures.map((fixture) =>
          makeTaskSummary({
            id: fixture.id,
            slug: fixture.slug,
            path: `${fixture.root ?? root}/epics/E0007-repohub-gui/${fixture.id}-${fixture.slug}`,
            taskCreationState: "creating",
          }),
        ),
        { id: "E0007", slug: "repohub-gui" },
      ),
    ],
  });
}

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
      [{ command: `set -eu\n${command}` }, result],
      [{ command: `cd "/ws"\n${command}` }, result],
      [
        {
          command: `EPIC=epics/E0007-repohub-gui\npivan-harness create-task-stub $EPIC guided-session-association --title "Guided session association" --json`,
        },
        result,
      ],
      [
        {
          command: `pivan-harness --workspace "/ws" create-task-stub epics/E0007-repohub-gui guided-session-association --title "Guided session association" --json`,
        },
        result,
      ],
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

  it("accepts the latest-20 guided stub publication matrix including the T622 wrapper shape", () => {
    const latest20Fixtures: StubFixture[] = [
      {
        id: "T622",
        slug: "remove-cockpit-folder-reveal-buttons",
        title: "Remove Cockpit Folder and Reveal header buttons",
        command:
          'set -eu\ncd "/ws"\npivan-harness create-task-stub "epics/E0007-repohub-gui" "remove-cockpit-folder-reveal-buttons" --title "Remove Cockpit Folder and Reveal header buttons" --json',
      },
      {
        id: "T621",
        slug: "kanban-card-create-task-button",
        title: "Add Kanban card Create task button",
        command:
          'set -euo pipefail\ncd "/ws"\npivan-harness create-task-stub "epics/E0007-repohub-gui" "kanban-card-create-task-button" --title "Add Kanban card Create task button" --json',
      },
      {
        id: "T620",
        slug: "guided-create-epic-variable-shape",
        title: "Guided Create epic variable shape",
        command:
          'set -euo pipefail\nepic=epics/E0007-repohub-gui\npivan-harness create-task-stub $epic "guided-create-epic-variable-shape" --title "Guided Create epic variable shape" --json',
      },
      {
        id: "T619",
        slug: "guided-create-separate-cd-shape",
        title: "Guided Create separate cd shape",
        command:
          'set -euo pipefail\ncd "/ws"\npivan-harness create-task-stub epics/E0007-repohub-gui guided-create-separate-cd-shape --title "Guided Create separate cd shape" --json',
      },
      {
        id: "T617",
        slug: "guided-create-safe-prelude-cd",
        title: "Guided Create safe prelude cd",
        command:
          'set -euo pipefail\ncd /ws\npivan-harness create-task-stub epics/E0007-repohub-gui guided-create-safe-prelude-cd --title "Guided Create safe prelude cd" --json',
      },
      {
        id: "T616",
        slug: "guided-create-direct-helper",
        title: "Guided Create direct helper",
        command:
          'pivan-harness create-task-stub epics/E0007-repohub-gui guided-create-direct-helper --title "Guided Create direct helper" --json',
      },
      {
        id: "T615",
        slug: "current-webcontent-memory-bucket-rca-fix",
        title: "Profile current WebContent memory and fix if proven",
        command:
          'set -euo pipefail\npivan-harness create-task-stub "/ws/epics/E0007-repohub-gui" "current-webcontent-memory-bucket-rca-fix" --title "Profile current WebContent memory and fix if proven" --json',
      },
      {
        id: "T614",
        slug: "guided-create-cd-and-helper",
        title: "Guided Create cd and helper",
        command:
          'cd "/ws" && pivan-harness create-task-stub epics/E0007-repohub-gui guided-create-cd-and-helper --title "Guided Create cd and helper" --json',
      },
      {
        id: "T613",
        slug: "guided-create-max-retries",
        title: "Guided Create max retries",
        command:
          'pivan-harness create-task-stub epics/E0007-repohub-gui guided-create-max-retries --title "Guided Create max retries" --max-retries 2 --json',
      },
    ];
    const matrixWorkspace = workspaceForFixtures(latest20Fixtures);

    for (const fixture of latest20Fixtures) {
      expect(
        validateGuidedTaskCreationEvidence({
          workspace: matrixWorkspace,
          toolName: "bash",
          toolInput: { command: fixture.command },
          resultContent: stubResult(fixture.id, fixture.slug),
          isError: false,
        }),
      ).toMatchObject({
        taskPath: `/ws/epics/E0007-repohub-gui/${fixture.id}-${fixture.slug}`,
        taskId: fixture.id,
      });
    }
  });

  it("accepts recent T749-era workspace and epic variable corpus families", () => {
    const recentRoot = "/Users/eyeone/IdeaProjects/km-repo-tasks";
    const recentFixtures: StubFixture[] = [
      {
        id: "T749",
        slug: "pi-rpc-session-shell-context",
        title: "Provide reusable Pi RPC session shell context",
        command:
          'set -e\nepic="/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui"\npivan-harness create-task-stub "$epic" pi-rpc-session-shell-context --title "Provide reusable Pi RPC session shell context" --json',
        root: recentRoot,
      },
      {
        id: "T748",
        slug: "cockpit-session-on-demand-history-hydration",
        title: "Hydrate Cockpit Session compact history on demand",
        command:
          'set -euo pipefail\nworkspace=\'/Users/eyeone/IdeaProjects/km-repo-tasks\'\nepic="$workspace/epics/E0007-repohub-gui"\npivan-harness create-task-stub "$epic" cockpit-session-on-demand-history-hydration --title "Hydrate Cockpit Session compact history on demand" --json',
        root: recentRoot,
      },
      {
        id: "T743",
        slug: "remote-ci-indicator-superseded-cancelled-run",
        title: "Remote CI indicator ignores superseded cancelled run",
        command:
          "set -euo pipefail\nworkspace='/Users/eyeone/IdeaProjects/km-repo-tasks'\nepic='epics/E0007-repohub-gui'\ncd \"$workspace\"\npivan-harness create-task-stub \"$epic\" 'remote-ci-indicator-superseded-cancelled-run' --title 'Remote CI indicator ignores superseded cancelled run' --json",
        root: recentRoot,
      },
      {
        id: "T726",
        slug: "task-stub-checklist-breadcrumb-fix",
        title: "Task Stub Checklist Breadcrumb Fix",
        command:
          'set -euo pipefail\nworkspace=\'/Users/eyeone/IdeaProjects/km-repo-tasks\'\ncd "$workspace"\npivan-harness create-task-stub epics/E0007-repohub-gui task-stub-checklist-breadcrumb-fix --title "Task Stub Checklist Breadcrumb Fix" --json',
        root: recentRoot,
      },
      {
        id: "T053",
        slug: "chat-composer-keyboard-spacing",
        title: "Fix chat composer keyboard and send-button spacing",
        command:
          'workspace=\'/Users/eyeone/IdeaProjects/km-repo-tasks\'\nepic="${workspace}/epics/E0007-repohub-gui"\npivan-harness create-task-stub "${epic}" chat-composer-keyboard-spacing --title "Fix chat composer keyboard and send-button spacing" --json',
        root: recentRoot,
      },
    ];
    const recentWorkspace = workspaceForFixtures(recentFixtures, recentRoot);

    for (const fixture of recentFixtures) {
      expect(
        validateGuidedTaskCreationEvidence({
          workspace: recentWorkspace,
          toolName: "functions.bash",
          toolInput: { command: fixture.command },
          resultContent: stubResult(fixture.id, fixture.slug, recentRoot),
          isError: false,
        })?.taskId,
      ).toBe(fixture.id);
    }
  });

  it("accepts the T131 Create-task session tail-limited helper output", () => {
    const t131Root = "/Users/eyeone/IdeaProjects/km-repo-tasks";
    const t131Path = `${t131Root}/epics/E0013-ai-garmin-connect-trainer/T131-raise-tool-budget-and-planner-guidance`;
    const t131Task = makeTaskSummary({
      id: "T131",
      slug: "raise-tool-budget-and-planner-guidance",
      path: t131Path,
      taskCreationState: "creating",
    });
    const t131Workspace = makeWorkspaceSummary({
      root: t131Root,
      epics: [
        makePivanEpicWithTasks([t131Task], { id: "E0013", slug: "ai-garmin-connect-trainer" }),
      ],
    });
    const t131Command =
      'cd /Users/eyeone/IdeaProjects/km-repo-tasks && pivan-harness create-task-stub epics/E0013-ai-garmin-connect-trainer raise-tool-budget-and-planner-guidance --title "Raise per-turn tool budget, exclude failed queries from budget, and add planner efficiency guidance" --json 2>&1 | tail -20';
    const t131Result = [
      "warning: leaving unrelated tracked paths unstaged while publishing task stub:",
      " M epics/E0007-repohub-gui/T798-cli-status-bar-elapsed-shared-indicators/trace.md",
      "warning: leaving unrelated untracked paths uncommitted while publishing task stub:",
      "?? epics/E0007-repohub-gui/T779-production-webcontent-memory-retention-profiling-rca/content/controlled-profile-outcome.md",
      JSON.stringify({
        attempts: [
          {
            attempt: 1,
            commit: "1c78bb16f5954537ed4d17839f51719606bc11ad",
            result: "pushed",
            task_id: "T131",
          },
        ],
        base_sha: "a59c380f7c22faaf4fd2e6e9f20527252db7c678",
        commit: "1c78bb16f5954537ed4d17839f51719606bc11ad",
        push_status: "pushed",
        task_dir: t131Path,
        task_id: "T131",
        version: null,
        version_dir: t131Path,
      }),
    ].join("\n");

    expect(
      validateGuidedTaskCreationEvidence({
        workspace: t131Workspace,
        toolName: "bash",
        toolInput: { command: t131Command, timeout: 180 },
        resultContent: t131Result,
        isError: false,
      }),
    ).toMatchObject({ task: t131Task, taskPath: t131Path, taskId: "T131" });

    const entries: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "stub-1", name: "bash", input: { command: t131Command }, ts: 1 },
      { type: "tool-result", toolUseId: "stub-1", content: t131Result, isError: false, ts: 2 },
    ];
    expect(
      findGuidedTaskCreationEvidenceInActivity({ workspace: t131Workspace, entries }),
    ).toMatchObject({ taskPath: t131Path, taskId: "T131" });
  });

  it("accepts representative historic wrapper families without accepting a broader shell", () => {
    const spacedRoot = "/Users/eyeone/Application Support/pivan-workspace";
    const historicFixtures: StubFixture[] = [
      {
        id: "T590",
        slug: "historic-standalone-cd",
        title: "Historic standalone cd",
        command:
          'cd "/Users/eyeone/Application Support/pivan-workspace"\npivan-harness create-task-stub epics/E0007-repohub-gui historic-standalone-cd --title "Historic standalone cd" --json',
        root: spacedRoot,
      },
      {
        id: "T606",
        slug: "historic-set-eu",
        title: "Historic set eu",
        command:
          'set -eu\npivan-harness create-task-stub epics/E0007-repohub-gui historic-set-eu --title "Historic set eu" --json',
        root: spacedRoot,
      },
      {
        id: "T610",
        slug: "historic-epic-variable",
        title: "Historic EPIC variable",
        command:
          'EPIC="/Users/eyeone/Application Support/pivan-workspace/epics/E0007-repohub-gui"\npivan-harness create-task-stub ${EPIC} historic-epic-variable --title "Historic EPIC variable" --json',
        root: spacedRoot,
      },
      {
        id: "T001",
        slug: "historic-workspace-option",
        title: "Historic workspace option",
        command:
          'pivan-harness --workspace "/Users/eyeone/Application Support/pivan-workspace" create-task-stub epics/E0007-repohub-gui historic-workspace-option --title "Historic workspace option" --json',
        root: spacedRoot,
      },
      {
        id: "T594",
        slug: "historic-direct-cd-wrapper",
        title: "Historic direct cd wrapper",
        command:
          'cd "/Users/eyeone/Application Support/pivan-workspace" && pivan-harness create-task-stub epics/E0007-repohub-gui historic-direct-cd-wrapper --title "Historic direct cd wrapper" --json',
        root: spacedRoot,
      },
    ];
    const historicWorkspace = workspaceForFixtures(historicFixtures, spacedRoot);

    for (const fixture of historicFixtures) {
      expect(
        validateGuidedTaskCreationEvidence({
          workspace: historicWorkspace,
          toolName: "functions.bash",
          toolInput: { command: fixture.command },
          resultContent: stubResult(fixture.id, fixture.slug, spacedRoot),
          isError: false,
        })?.taskId,
      ).toBe(fixture.id);
    }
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
      " M epics/E0007-repohub-gui/T613-new-ai-session-dialog-epic-under-task-type/plan.md",
      JSON.stringify({
        attempts: [{ attempt: 1, commit: "c".repeat(40), result: "pushed", task_id: "T615" }],
        base_sha: "d".repeat(40),
        commit: "c".repeat(40),
        push_status: "pushed",
        task_dir: t615Path,
        task_id: "T615",
        version: null,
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
    ["arbitrary output pipe", { toolInput: { command: `${command} | cat` } }],
    [
      "workspace cd outside the workspace",
      { toolInput: { command: workspaceCdCommand.replace('"/ws"', '"/tmp"') } },
    ],
    ["missing json flag", { toolInput: { command: command.replace(" --json", "") } }],
    [
      "workspace variable outside workspace",
      {
        toolInput: {
          command: `workspace=/tmp\ncd "$workspace"\n${command}`,
        },
      },
    ],
    [
      "unused workspace variable before literal helper",
      {
        toolInput: {
          command: `workspace=/ws\n${command}`,
        },
      },
    ],
    [
      "workspace variable lookalike outside epic path",
      {
        toolInput: {
          command: `workspace=/ws\nepic="$workspace/tmp/E0007-repohub-gui"\npivan-harness create-task-stub "$epic" guided-session-association --title "Guided session association" --json`,
        },
      },
    ],
    ["unsafe multiline prelude", { toolInput: { command: `echo nope\n${command}` } }],
    [
      "extra command after safe prelude",
      { toolInput: { command: `${safePreludeCommand}\necho done` } },
    ],
    [
      "absolute epic path outside the workspace",
      { toolInput: { command: absoluteEpicCommand.replace("/ws/epics", "/tmp/epics") } },
    ],
    [
      "unsafe variable lookalike with extra command",
      {
        toolInput: {
          command: `EPIC=epics/E0007-repohub-gui\npivan-harness create-task-stub $EPIC guided-session-association --title "Guided session association" --json\necho done`,
        },
      },
    ],
    [
      "unused epic variable before literal helper",
      {
        toolInput: {
          command: `EPIC=epics/E0007-repohub-gui\npivan-harness create-task-stub epics/E0007-repohub-gui guided-session-association --title "Guided session association" --json`,
        },
      },
    ],
    [
      "workspace option outside workspace",
      {
        toolInput: {
          command: `pivan-harness --workspace /tmp create-task-stub epics/E0007-repohub-gui guided-session-association --title "Guided session association" --json`,
        },
      },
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
