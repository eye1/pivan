// Committed fictional base mock for demo mode (T1896). Every name, path, person,
// repository and cost here is invented. Typed against the frontend service types
// so `tsc` catches drift; dates are relative to the compose time so analytics stay
// populated. scripts/demo_mock_compose.mjs validates the composed result.
import type { DemoMock, DemoCommandMock, DemoEventStep } from "../../src/demo/mockFormat";
import type { EpicSummary, TaskSummary, WorkspaceSummary } from "../../src/types";
import type { KanbanMetadata } from "../../src/shared/kanban";
import type { PiRpcActivityEntry } from "../../src/shared/piActivity";
import type { PiResponseMeasurement } from "../../src/shared/piResponseMeasurement";
import type {
  RecoveryAttachment,
  RecoveryBootstrap,
  RecoverySession,
} from "../../src/services/frontendRecovery";
import type { TaskScreenshot } from "../../src/services/workspace";
import type { StorageUsageSnapshot } from "../../src/services/storageUsage";
import type {
  GitComparison,
  GitComparisonContent,
  GitComparisonEntry,
  MultiRepoGitStatus,
} from "../../src/shared/git";
import type { WorkspaceGitBackgroundSnapshot } from "../../src/shared/gitBackground";
import type {
  WorkspaceSetupState,
  WorkspaceTemplateDriftReport,
} from "../../src/shared/onboarding";

export const ROOT = "/demo/northwind";
const REPOS = `${ROOT}/repositories`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Lane = KanbanMetadata["currentLane"];
type Fictional = {
  id: string;
  slug: string;
  goal: string;
  lane: Lane;
  status: string;
  progress: number;
  /** Days ago the task was created / finished (finished only for Done). */
  createdDaysAgo: number;
  doneDaysAgo?: number;
  hoursOfWork?: number;
  session?: { rpc: string; cockpit: number; running: boolean };
  pr?: { number: number; state: string; ci: string };
  costUsd?: number;
  planningCostUsd?: number;
};

const EPICS: Array<{ id: string; slug: string; tasks: Fictional[] }> = [
  {
    id: "E0003",
    slug: "trailhead-mobile-app",
    tasks: [
      {
        id: "T0141",
        slug: "offline-trail-maps",
        goal: "Let hikers download a trail map before leaving coverage and open it offline with the route and waypoints intact.",
        lane: "Coding",
        status: "🟡 In progress",
        progress: 45,
        createdDaysAgo: 3,
        hoursOfWork: 5,
        session: { rpc: "demo-session-maps", cockpit: 11, running: true },
        costUsd: 4.12,
        planningCostUsd: 1.38,
      },
      {
        id: "T0142",
        slug: "elevation-profile-chart",
        goal: "Show an elevation profile under each route so hikers can judge the climb before they start.",
        lane: "QA",
        status: "🟡 In progress",
        progress: 80,
        createdDaysAgo: 4,
        hoursOfWork: 9,
        session: { rpc: "demo-session-elevation", cockpit: 12, running: false },
        pr: { number: 87, state: "open", ci: "running" },
        costUsd: 6.4,
        planningCostUsd: 0.92,
      },
      {
        id: "T0143",
        slug: "share-route-link",
        goal: "Share a planned route as a link that opens in the app or in a browser preview.",
        lane: "Intake",
        status: "🟡 Not started",
        progress: 0,
        createdDaysAgo: 1,
      },
      {
        id: "T0138",
        slug: "trail-difficulty-badges",
        goal: "Mark each trail easy, moderate or hard from distance, climb and surface.",
        lane: "Done",
        status: "✅ Done",
        progress: 100,
        createdDaysAgo: 9,
        doneDaysAgo: 6,
        hoursOfWork: 4,
        costUsd: 3.05,
      },
      {
        id: "T0136",
        slug: "weather-at-trailhead",
        goal: "Show the forecast for the trailhead on the route card.",
        lane: "Done",
        status: "✅ Done",
        progress: 100,
        createdDaysAgo: 14,
        doneDaysAgo: 11,
        hoursOfWork: 7,
        costUsd: 5.2,
      },
    ],
  },
  {
    id: "E0004",
    slug: "booking-service-api",
    tasks: [
      {
        id: "T0207",
        slug: "group-booking-discounts",
        goal: "Apply a group discount when a booking has six or more guests, with the rule visible on the receipt.",
        lane: "Review/PR",
        status: "🟡 In progress",
        progress: 90,
        createdDaysAgo: 5,
        hoursOfWork: 6,
        session: { rpc: "demo-session-discounts", cockpit: 13, running: false },
        pr: { number: 212, state: "open", ci: "passed" },
        costUsd: 7.85,
        planningCostUsd: 1.1,
      },
      {
        id: "T0208",
        slug: "cancellation-window-rules",
        goal: "Let each hut set its own free-cancellation window and show it before payment.",
        lane: "Coding",
        status: "🟡 In progress",
        progress: 20,
        createdDaysAgo: 2,
        hoursOfWork: 2,
        session: { rpc: "demo-session-cancel", cockpit: 14, running: true },
        costUsd: 1.9,
        planningCostUsd: 0.74,
      },
      {
        id: "T0204",
        slug: "rate-limit-public-search",
        goal: "Rate-limit the public availability search per client without slowing logged-in guests.",
        lane: "Done",
        status: "✅ Done",
        progress: 100,
        createdDaysAgo: 12,
        doneDaysAgo: 3,
        hoursOfWork: 11,
        costUsd: 9.3,
      },
      {
        id: "T0203",
        slug: "invoice-pdf-layout",
        goal: "Produce a clean single-page invoice PDF with the hut logo and tax lines.",
        lane: "Done",
        status: "✅ Done",
        progress: 100,
        createdDaysAgo: 16,
        doneDaysAgo: 9,
        hoursOfWork: 3,
        costUsd: 2.45,
      },
      {
        id: "T0201",
        slug: "audit-log-retention",
        goal: "Keep booking audit logs for 400 days and purge older entries nightly.",
        lane: "Done",
        status: "✅ Done",
        progress: 100,
        createdDaysAgo: 22,
        doneDaysAgo: 18,
        hoursOfWork: 5,
        costUsd: 3.6,
      },
    ],
  },
  {
    id: "E0005",
    slug: "field-guide-content",
    tasks: [
      {
        id: "T0310",
        slug: "alpine-flora-glossary",
        goal: "Write a glossary of fifty alpine plants with photos credited to their authors.",
        lane: "Intake",
        status: "🟡 Not started",
        progress: 0,
        createdDaysAgo: 0,
      },
      {
        id: "T0306",
        slug: "safety-checklist-rewrite",
        goal: "Rewrite the pre-hike safety checklist in plain language and check it with two mountain guides.",
        lane: "Done",
        status: "✅ Done",
        progress: 100,
        createdDaysAgo: 8,
        doneDaysAgo: 1,
        hoursOfWork: 3,
        costUsd: 1.75,
      },
    ],
  },
];

const OPERATOR = "Ada Example";
const MODEL = { provider: "demo-ai", id: "orion-large" };
const PLANNER = "demo-ai/orion-large";

const taskPath = (epic: { id: string; slug: string }, task: Fictional) =>
  `${ROOT}/epics/${epic.id}-${epic.slug}/${task.id}-${task.slug}`;
const iso = (now: number, ms: number) => new Date(now - ms).toISOString();

function kanban(now: number, epic: { id: string; slug: string }, task: Fictional): KanbanMetadata {
  const started = task.hoursOfWork ? now - task.createdDaysAgo * DAY + 2 * HOUR : null;
  return {
    schemaVersion: 1,
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    ownerSession: null,
    lastUpdated: iso(now, HOUR),
    allowedActions: [],
    forbiddenActions: [],
    timeBudget: null,
    stopConditions: [],
    lanePersona: null,
    hitlGates: { qaManualSmoke: false, reviewPr: false, deployRelease: false },
    currentLane: task.lane,
    substate: task.session?.running ? "Running" : task.lane === "Done" ? "Complete" : null,
    returnCount: 0,
    targetReturnLane: null,
    repositories: task.hoursOfWork
      ? [
          {
            name: epic.slug,
            baseBranch: "main",
            featureBranch: `${task.id.toLowerCase()}-${task.slug}`,
            deployTarget: null,
            pullRequests: task.pr
              ? [
                  {
                    number: task.pr.number,
                    url: `https://git.example.test/northwind/${epic.slug}/pull/${task.pr.number}`,
                    state: task.pr.state,
                    ci: task.pr.ci,
                    taskLink: null,
                  },
                ]
              : [],
          },
        ]
      : [],
    guardrails: [],
    handoffNextAction: task.session?.running
      ? "Implementation is running in the linked AI session."
      : task.lane === "Review/PR"
        ? "Wait for review, then merge the checked PR."
        : null,
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: task.session
      ? {
          runState: task.session.running ? "running" : "idle",
          runId: `run-${task.id.toLowerCase()}`,
          attempt: 1,
          controller: "gui-kanban-one-click",
          taskPath: taskPath(epic, task),
          version: null,
          piSession: `${task.session.rpc} cockpit:${task.session.cockpit}`,
          piSessionName: `${task.id} ${task.slug}`,
          piSessionPath: `${ROOT}/.sessions/${task.session.rpc}.jsonl`,
          continuationOf: null,
          executionModel: PLANNER,
          sessionCostUsd: task.costUsd ?? null,
          started: started ? new Date(started).toISOString() : null,
          lastHeartbeat: iso(now, 60_000),
          pauseRequested: null,
          stopRequested: null,
          stopReason: null,
          lastOutcome: null,
        }
      : null,
    implementationStartedAt: started ? new Date(started).toISOString() : null,
    createdWithPivanVersion: "0.5.6",
    firstImplementationPivanVersion: started ? "0.5.6" : undefined,
    plannerModel: PLANNER,
    planningSessionCostUsd: task.planningCostUsd ?? null,
    warnings: [],
    historicalExecutionEvidence: [],
  };
}

function taskSummary(
  now: number,
  epic: { id: string; slug: string },
  task: Fictional,
): TaskSummary {
  const done = task.doneDaysAgo !== undefined ? iso(now, task.doneDaysAgo * DAY) : null;
  const created = new Date(now - task.createdDaysAgo * DAY).toISOString().slice(0, 10);
  return {
    id: task.id,
    slug: task.slug,
    path: taskPath(epic, task),
    hasChecklist: true,
    hasTechSpec: Boolean(task.hoursOfWork),
    statusText: task.status,
    progressText: `${task.progress}%`,
    progressPercent: task.progress,
    taskCreationState: "finalized",
    createdBy: OPERATOR,
    createdDate: created,
    completedAt: done,
    terminalAt: done,
    goalText: task.goal,
    whatsLeftText: null,
    notesText: null,
    planGoalText: task.goal,
    planSummaryText: null,
    lock: task.session?.running ? { owner: OPERATOR, started: iso(now, 2 * HOUR) } : null,
    kanban: kanban(now, epic, task),
  };
}

function workspace(now: number): WorkspaceSummary {
  const epics: EpicSummary[] = EPICS.map((epic) => ({
    id: epic.id,
    slug: epic.slug,
    path: `${ROOT}/epics/${epic.id}-${epic.slug}`,
    statusText: "🟡 In progress",
    tasks: epic.tasks.map((task) => taskSummary(now, epic, task)),
  }));
  return {
    root: ROOT,
    repositoriesRoot: REPOS,
    epics,
    repos: EPICS.slice(0, 2).map((epic) => ({
      name: epic.slug,
      path: `${REPOS}/${epic.slug}`,
      isGitRepo: true,
    })),
    currentUser: { name: OPERATOR, error: null },
  };
}

// ---- Task documents shown in the Cockpit -----------------------------------

const MAPS = taskPath(EPICS[0], EPICS[0].tasks[0]);
const MAPS_DOCS: Record<string, string> = {
  "checklist.md": `# Task T0141 — Offline trail maps

## Status: 🟡 In progress

## Goal

Let hikers download a trail map before leaving coverage and open it offline with the route and waypoints intact.

## Phases

### Phase 1 — Storage and download

- [x] Choose the tile format and size budget (≤ 40 MB per region).
- [x] Download a region in the background with resume after a dropped connection.
- [x] Store tiles in the app cache with an expiry of 30 days.

### Phase 2 — Offline viewing

- [x] Render cached tiles when the device is offline.
- [ ] Draw the route and waypoints on top of cached tiles.
- [ ] Show a clear "offline" badge and the map's download date.

### Phase 3 — Validation and delivery

- [ ] Smoke on a phone in airplane mode; capture the route view.
- [ ] Open the PR, wait for required checks and merge.
`,
  "plan.md": `# Plan — Offline trail maps

## Problem

Most trails in the guide lose coverage within the first kilometre. Hikers currently see a blank map exactly when they need it.

## Approach

Pre-download vector tiles for a bounding box around the route, cache them with an expiry, and fall back to the cache whenever the network is unavailable. Route and waypoint overlays reuse the existing renderer.

## Acceptance

1. A downloaded route opens in airplane mode with its route line and waypoints.
2. A failed download resumes without starting over.
3. The map shows when it was downloaded.
`,
  "trace.md": `# Trace — Offline trail maps

### Day 1 09:12
- Chose vector tiles at zoom 10–15; a typical region is 18–32 MB.

### Day 1 14:40
- Background download with resume works; dropped-connection test passes.

### Day 2 10:05
- Offline rendering reads from the cache; next: route and waypoint overlay.
`,
  "friction.md": `# Friction — Offline trail maps

### 2026-11-29 11:20 — Emulator network toggle needs a restart

- Scope: task
- Type: hidden-overhead
- Layer: repo-recipe
- Finding: switching the phone emulator offline needs a full restart; a documented one-line toggle would save about ten minutes per smoke.
- Evidence: three restarts during the offline-rendering smoke.
`,
  "tech-spec.md": `# Tech spec — Offline trail maps

- Tiles: vector, zoom 10–15, bounding box = route ± 2 km.
- Cache: app-private directory, 30-day expiry, LRU eviction above 400 MB.
- Download: background task, resumable by tile index.
`,
};

function documents(): DemoCommandMock {
  return {
    cases: Object.entries(MAPS_DOCS).map(([name, content]) => ({
      match: { path: `${MAPS}/${name}` },
      value: content,
    })),
    default: { error: "No such file in the demo workspace" },
  };
}

// ---- Recovered AI sessions --------------------------------------------------

type DemoSession = {
  rpc: string;
  cockpit: number;
  task: string | null;
  epicId: string;
  name: string;
  running: boolean;
  entries: PiRpcActivityEntry[];
  question?: RecoveryAttachment["question"];
  cost: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
};

const t = (now: number, minutesAgo: number) => now - minutesAgo * 60_000;

function mapsEntries(now: number): PiRpcActivityEntry[] {
  return [
    {
      type: "initial-prompt",
      source: "kanban-dispatcher",
      text: "Run task T0141 offline-trail-maps end to end: execute the checklist, validate and deliver.",
      ts: t(now, 150),
    },
    {
      type: "thinking",
      delta: "Phase 2 remains: overlay the route on cached tiles.",
      ts: t(now, 148),
      complete: true,
    },
    ...readEntries(now),
    {
      type: "tool-use",
      id: "tu-fail",
      name: "bash",
      input: { command: "npm run e2e -- offline" },
      ts: t(now, 144),
    },
    {
      type: "tool-result",
      toolUseId: "tu-fail",
      toolName: "bash",
      content: "Error: emulator is not running (start it with `npm run emulator`)",
      isError: true,
      ts: t(now, 144),
      durationMs: 6_200,
    },
    {
      type: "tool-use",
      id: "tu-log",
      name: "bash",
      input: { command: "npm run build:tiles -- --region alps-west" },
      ts: t(now, 143),
    },
    {
      type: "tool-result",
      toolUseId: "tu-log",
      toolName: "bash",
      content: "Packed 4,812 tiles for alps-west (28.4 MB).",
      exactResultBytes: 186_000,
      isError: false,
      ts: t(now, 142),
      durationMs: 74_000,
    },
    {
      type: "tool-use",
      id: "tu-2",
      name: "bash",
      input: { command: "npm test -- map/offline" },
      ts: t(now, 140),
    },
    {
      type: "tool-result",
      toolUseId: "tu-2",
      toolName: "bash",
      content: "Test Files  4 passed (4)\n     Tests  31 passed (31)",
      isError: false,
      ts: t(now, 139),
      durationMs: 48_000,
    },
    {
      type: "tool-use",
      id: "tu-3",
      name: "edit",
      input: { path: "src/map/RouteOverlay.ts" },
      ts: t(now, 30),
    },
    {
      type: "tool-result",
      toolUseId: "tu-3",
      toolName: "edit",
      content: "Successfully replaced 2 block(s) in src/map/RouteOverlay.ts.",
      isError: false,
      ts: t(now, 30),
      durationMs: 25,
    },
    {
      type: "text",
      delta:
        "The route overlay now draws from cached tiles. Next I'm adding the offline badge with the download date, then the airplane-mode smoke.",
      ts: t(now, 2),
      assistantMessage: { finalized: true },
    },
  ];
}

/** Reads with exact sizes: two large source files and the skill files a session loads. */
function readEntries(now: number): PiRpcActivityEntry[] {
  const reads: Array<[string, number]> = [
    [`${ROOT}/.agents/skills/mobile-release/SKILL.md`, 41_200],
    [`${ROOT}/AGENTS.md`, 9_800],
    [`${REPOS}/trailhead-mobile-app/src/map/OfflineTileSource.ts`, 23_600],
    [`${REPOS}/trailhead-mobile-app/src/map/TileCache.ts`, 14_900],
    [`${REPOS}/trailhead-mobile-app/docs/map-rendering.md`, 7_400],
  ];
  return reads.flatMap(([path, bytes], index): PiRpcActivityEntry[] => [
    { type: "tool-use", id: `rd-${index}`, name: "read", input: { path }, ts: t(now, 147 - index) },
    {
      type: "tool-result",
      toolUseId: `rd-${index}`,
      toolName: "read",
      filePath: path,
      content: `(${bytes} bytes)`,
      readSize: {
        lines: Math.round(bytes / 38),
        chars: bytes,
        bytes,
        label: `${Math.round(bytes / 38)} lines`,
      },
      isError: false,
      ts: t(now, 147 - index),
      durationMs: 30 + index * 5,
    },
  ]);
}

const QUESTIONNAIRE = {
  type: "pivan-questionnaire",
  title: "Clarify alpine flora glossary",
  questions: [
    {
      id: "scope",
      label: "Scope",
      prompt: "Which plants should the first version cover?",
      options: [
        { value: "fifty", label: "Fifty most common" },
        { value: "protected", label: "Protected species only" },
        { value: "region", label: "One region first" },
      ],
      allowOther: true,
    },
    {
      id: "photos",
      label: "Photos",
      prompt: "Where should the photos come from?",
      options: [
        { value: "licensed", label: "Licensed library" },
        { value: "community", label: "Community submissions" },
      ],
      allowOther: true,
    },
  ],
};

function createEntries(now: number): PiRpcActivityEntry[] {
  return [
    {
      type: "user-input",
      text: "New task: a glossary of alpine plants for the field guide, with photos.",
      ts: t(now, 6),
    },
    {
      type: "text",
      delta: "```json\n" + JSON.stringify(QUESTIONNAIRE, null, 2) + "\n```",
      ts: t(now, 5),
      assistantMessage: { finalized: true },
    },
  ];
}

function assistantEntries(now: number): PiRpcActivityEntry[] {
  return [
    {
      type: "user-input",
      text: "Plan the booking epic's next two tasks and start creating them in the background.",
      ts: t(now, 12),
    },
    {
      type: "text",
      delta:
        "I'll delegate both tickets to background Create sessions so you can answer their questions from AI Sessions:\n\n- **Waitlist when a hut is full** — notify guests when a bed frees up.\n- **Split payment between guests** — each guest pays their own share.",
      ts: t(now, 11),
      assistantMessage: { finalized: true },
    },
    {
      type: "tool-use",
      id: "tc-1",
      name: "bash",
      input: { command: "pivan-harness task-create-session --input waitlist.json" },
      ts: t(now, 10),
    },
    {
      type: "tool-result",
      toolUseId: "tc-1",
      toolName: "bash",
      content:
        "Create session requested: waitlist-when-hut-full (background; answer in AI Sessions).",
      isError: false,
      ts: t(now, 10),
      durationMs: 900,
    },
    {
      type: "tool-use",
      id: "tc-2",
      name: "bash",
      input: { command: "pivan-harness task-create-session --input split-payment.json" },
      ts: t(now, 9),
    },
    {
      type: "tool-result",
      toolUseId: "tc-2",
      toolName: "bash",
      content:
        "Create session requested: split-payment-between-guests (background; answer in AI Sessions).",
      isError: false,
      ts: t(now, 9),
      durationMs: 850,
    },
    {
      type: "text",
      delta: "Both Create sessions are running. Neither ticket is started until you approve it.",
      ts: t(now, 8),
      assistantMessage: { finalized: true },
    },
  ];
}

function sessions(now: number): DemoSession[] {
  const [mobile, booking] = EPICS;
  const short = (text: string): PiRpcActivityEntry[] => [
    { type: "text", delta: text, ts: t(now, 20), assistantMessage: { finalized: true } },
  ];
  return [
    {
      rpc: "demo-session-maps",
      cockpit: 11,
      task: taskPath(mobile, mobile.tasks[0]),
      epicId: mobile.id,
      name: "T0141 offline-trail-maps",
      running: true,
      entries: mapsEntries(now),
      cost: 4.12,
      tokens: { input: 182_400, output: 21_300, cacheRead: 1_240_000, cacheWrite: 96_000 },
    },
    {
      rpc: "demo-session-elevation",
      cockpit: 12,
      task: taskPath(mobile, mobile.tasks[1]),
      epicId: mobile.id,
      name: "T0142 elevation-profile-chart",
      running: false,
      entries: short(
        "PR #87 is open and its checks are running; validation smoke passed on both screen sizes.",
      ),
      cost: 6.4,
      tokens: { input: 240_000, output: 30_100, cacheRead: 1_900_000, cacheWrite: 120_000 },
    },
    {
      rpc: "demo-session-discounts",
      cockpit: 13,
      task: taskPath(booking, booking.tasks[0]),
      epicId: booking.id,
      name: "T0207 group-booking-discounts",
      running: false,
      entries: short("PR #212 passed all required checks and is waiting for review."),
      cost: 7.85,
      tokens: { input: 310_000, output: 41_000, cacheRead: 2_300_000, cacheWrite: 150_000 },
    },
    {
      rpc: "demo-session-cancel",
      cockpit: 14,
      task: taskPath(booking, booking.tasks[1]),
      epicId: booking.id,
      name: "T0208 cancellation-window-rules",
      running: true,
      entries: short("Adding the per-hut cancellation window to the booking schema."),
      cost: 1.9,
      tokens: { input: 90_000, output: 9_800, cacheRead: 420_000, cacheWrite: 40_000 },
    },
    {
      rpc: "demo-session-create",
      cockpit: 15,
      task: null,
      epicId: "E0005",
      name: "Create · alpine-flora-glossary",
      running: false,
      entries: createEntries(now),
      cost: 0.42,
      tokens: { input: 21_000, output: 2_100, cacheRead: 80_000, cacheWrite: 9_000 },
    },
    {
      rpc: "demo-session-assistant",
      cockpit: 16,
      task: null,
      epicId: booking.id,
      name: "Epic assistant · booking-service-api",
      running: false,
      entries: assistantEntries(now),
      cost: 0.88,
      tokens: { input: 44_000, output: 5_200, cacheRead: 160_000, cacheWrite: 14_000 },
    },
  ];
}

function measurement(session: DemoSession): PiResponseMeasurement {
  const calls = Math.max(8, Math.round(session.cost * 9));
  const pending = session.running ? 1 : 0;
  const measured = calls - pending;
  return {
    generation: 1,
    sequence: calls,
    attempt: 1,
    phase: session.running ? "tools" : "idle",
    elapsedMs: 0,
    firstMs: null,
    lastMs: null,
    samples: [],
    completed: null,
    retryAttempt: null,
    retryDelayMs: null,
    rateLimited: false,
    callStatistics: {
      persistence: "saved",
      restored: true,
      sessionPath: `${ROOT}/.sessions/${session.rpc}.jsonl`,
      summary: {
        calls,
        retries: 1,
        completed: measured - 1,
        failures: 1,
        cancelled: 0,
        interrupted: 0,
        incomplete: 0,
        pending,
        firstMsSum: measured * 1_900,
        firstMeasuredCount: measured,
        durationMsSum: measured * 14_000,
        durationMeasuredCount: measured,
        outputTokensSum: session.tokens.output,
        rateDurationMsSum: (measured - 1) * 9_000,
        rateMeasuredCount: measured - 1,
        answer: {
          firstMsSum: measured * 1_900,
          firstMeasuredCount: measured,
          outputTokensSum: session.tokens.output,
          outputMsSum: (measured - 1) * 9_000,
          rateMeasuredCount: measured - 1,
        },
      },
    },
  };
}

function attachment(session: DemoSession): RecoveryAttachment {
  const path = `${ROOT}/.sessions/${session.rpc}.jsonl`;
  return {
    sequence: 1,
    runtime: {
      sessionFile: path,
      sessionId: session.rpc,
      sessionName: session.name,
      isStreaming: false,
      isCompacting: false,
      pendingMessageCount: 0,
      model: { ...MODEL, contextWindow: 400_000 },
      thinkingLevel: "medium",
    },
    history: {
      sessionPath: path,
      entries: session.entries,
      savedEpicGrouping: { workspaceRoot: ROOT, epicId: session.epicId },
      savedSettings: { model: MODEL, thinkingLevel: "medium" },
    },
    partial: null,
    tools: [],
    question: session.question ?? null,
    compacting: false,
    running: session.running,
    stats: {
      sessionId: session.rpc,
      sessionFile: path,
      cost: session.cost,
      tokens: { ...session.tokens, total: session.tokens.input + session.tokens.output },
    },
    measurement: measurement(session),
  };
}

// ---- Smoke evidence ---------------------------------------------------------

/** A small dark PNG drawn as an SVG data URL keeps the mock text-only. */
function screenshotDataUrl(label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="920"><rect width="100%" height="100%" fill="#1d2126"/><rect x="60" y="60" width="1320" height="120" rx="14" fill="#2b3a4a"/><text x="100" y="135" font-family="Helvetica" font-size="44" fill="#e8eef5">${label}</text><path d="M120 760 L420 520 L640 640 L900 360 L1300 300" stroke="#6fb36f" stroke-width="10" fill="none"/><circle cx="420" cy="520" r="18" fill="#e5b84b"/><circle cx="900" cy="360" r="18" fill="#e5b84b"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function screenshots(now: number): TaskScreenshot[] {
  return ["offline-route-airplane-mode.png", "offline-badge-download-date.png"].map((name, i) => ({
    name,
    version: `v${i + 1}`,
    modifiedMs: now - (i + 1) * 40 * 60_000,
    size: 412_000 - i * 31_000,
  }));
}

// ---- Startup facts ----------------------------------------------------------

function storage(now: number): StorageUsageSnapshot {
  const category = (gb: number) => ({
    allocatedBytes: Math.round(gb * 1024 ** 3),
    status: "complete" as const,
    issues: 0,
    observedAt: now,
  });
  return {
    workspaceRoot: ROOT,
    generation: 1,
    observedAt: now,
    refreshing: false,
    stale: false,
    durationMs: 120,
    categories: [
      category(1.2),
      category(3.4),
      category(0.1),
      category(0.6),
      category(2.1),
      category(0.2),
    ],
    error: null,
  } as StorageUsageSnapshot;
}

function gitStatus(): MultiRepoGitStatus {
  const worktree = MAPS_WORKTREE;
  const changed = (path: string, status: string) => ({
    path: `${worktree}/${path}`,
    repoRelativePath: path,
    status,
  });
  const feature: MultiRepoGitStatus[number] = {
    repoRoot: worktree,
    displayName: "trailhead-mobile-app · t0141-offline-trail-maps",
    rootKind: "feature-worktree",
    rootKindLabel: "Task worktree",
    repoName: "trailhead-mobile-app",
    worktreeName: "t0141-offline-trail-maps",
    branch: "t0141-offline-trail-maps",
    upstream: "origin/t0141-offline-trail-maps",
    aheadBy: 3,
    behindBy: 0,
    files: [
      changed("src/map/RouteOverlay.ts", "M"),
      changed("src/map/OfflineBadge.tsx", "A"),
      changed("src/map/TileCache.ts", "M"),
      changed("src/map/__tests__/offlineBadge.test.ts", "A"),
    ],
  };
  return [
    feature,
    ...EPICS.slice(0, 2).map((epic) => ({
      repoRoot: `${REPOS}/${epic.slug}`,
      displayName: epic.slug,
      rootKind: "canonical-clone" as const,
      rootKindLabel: "Repository",
      repoName: epic.slug,
      worktreeName: null,
      branch: "main",
      upstream: "origin/main",
      aheadBy: 0,
      behindBy: 0,
      files: [],
    })),
  ];
}

const ROUTE_OVERLAY_BEFORE = `import type { Route } from "./types";

export function drawRoute(map: MapView, route: Route) {
  map.addLine(route.points, { color: "#2e7d32", width: 4 });
}
`;
const ROUTE_OVERLAY_AFTER = `import type { Route, Waypoint } from "./types";
import { cachedTiles } from "./TileCache";

export function drawRoute(map: MapView, route: Route) {
  const source = map.isOffline ? cachedTiles(route.region) : map.liveTiles;
  map.addLine(route.points, { color: "#2e7d32", width: 4, source });
  route.waypoints.forEach((point: Waypoint) => map.addMarker(point, { label: point.name }));
}
`;

const OFFLINE_BADGE = `import type { MapView } from "./types";

export function OfflineBadge({ map, downloadedAt }: { map: MapView; downloadedAt: Date }) {
  if (!map.isOffline) return null;
  const days = Math.round((Date.now() - downloadedAt.getTime()) / 86_400_000);
  return <span className="offline-badge">Downloaded {days} days ago</span>;
}
`;

/** Diff content of one changed file in the demo worktree. */
function comparisonContent(path: string): GitComparisonContent {
  const added = (modified: string): GitComparisonContent => ({
    original: "",
    modified,
    notice: null,
  });
  const found = [
    {
      path: "src/map/RouteOverlay.ts",
      content: { original: ROUTE_OVERLAY_BEFORE, modified: ROUTE_OVERLAY_AFTER, notice: null },
    },
    { path: "src/map/OfflineBadge.tsx", content: added(OFFLINE_BADGE) },
    {
      path: "src/map/OfflineTileSource.ts",
      content: added(
        `export function offlineTileSource(region: string) {\n  return { region, url: \`cache://tiles/\${region}\` };\n}\n`,
      ),
    },
    {
      path: "src/map/TileCache.ts",
      content: {
        original: "export const cache = new Map<string, Uint8Array>();\n",
        modified:
          "export const cache = new Map<string, Uint8Array>();\nexport const TTL_DAYS = 30;\n\nexport function cachedTiles(region: string) {\n  return cache.get(region);\n}\n",
        notice: null,
      },
    },
    {
      path: "src/map/__tests__/tileCache.test.ts",
      content: added(
        `import { cachedTiles } from "../TileCache";\n\ntest("returns nothing for an uncached region", () => {\n  expect(cachedTiles("alps-west")).toBeUndefined();\n});\n`,
      ),
    },
  ].find((item) => item.path === path);
  if (!found) throw new Error(`demo mock has no comparison content for ${path}`);
  return found.content;
}

const MAPS_WORKTREE = `${ROOT}/worktrees/trailhead-mobile-app/t0141-offline-trail-maps`;

const comparisonEntry = (
  path: string,
  status: string,
  scope: GitComparisonEntry["scope"],
): GitComparisonEntry => ({ path, oldPath: null, status, scope });

const BRANCH_ENTRIES = [
  comparisonEntry("src/map/OfflineTileSource.ts", "A", "branch"),
  comparisonEntry("src/map/TileCache.ts", "M", "branch"),
  comparisonEntry("src/map/__tests__/tileCache.test.ts", "A", "branch"),
];
const LOCAL_ENTRIES = [
  comparisonEntry("src/map/RouteOverlay.ts", "M", "unstaged"),
  comparisonEntry("src/map/OfflineBadge.tsx", "A", "untracked"),
];

function comparison(now: number): GitComparison {
  return {
    root: MAPS_WORKTREE,
    branch: "t0141-offline-trail-maps",
    head: "4f9c2e1",
    target: {
      repository: "northwind/trailhead-mobile-app",
      reference: "origin/main",
      source: "Recorded base",
      confirmed: true,
      sha: "a81d3b7",
      mergeBase: "a81d3b7",
    },
    metadataPaths: [],
    branchError: null,
    branchEntries: BRANCH_ENTRIES,
    localEntries: LOCAL_ENTRIES,
    branchLimited: false,
    localLimited: false,
    observedAt: now - 30_000,
  };
}

const gitBackground = (now: number): WorkspaceGitBackgroundSnapshot => ({
  workspaceRoot: ROOT,
  generation: 1,
  revision: 1,
  sequence: 1,
  enabled: false,
  running: false,
  lastAttemptAt: now - 5 * 60_000,
  refreshOpportunity: 0,
  outcome: null,
});

const setupState: WorkspaceSetupState = {
  hasWorkspace: true,
  workspaceRoot: ROOT,
  validation: { valid: true, path: ROOT, markers: [], errors: [] },
  recommendedPath: ROOT,
  cloneRemote: "",
  cloneCommand: [],
};

const drift: WorkspaceTemplateDriftReport = {
  workspaceRoot: ROOT,
  checkedRequiredFileCount: 12,
  missingRequiredFiles: [],
  changedRequiredFiles: [],
};

// ---- The mock ---------------------------------------------------------------

const PI_CHANNELS = [
  "status",
  "text",
  "thinking",
  "thinking-end",
  "message-end",
  "tool-use",
  "tool-result",
  "file-editing",
  "file-edited",
  "toolcall-update",
  "question",
  "done",
  "agent-start",
  "agent-end",
  "tool-output-update",
  "queue-update",
  "progress",
  "compaction-start",
  "compaction-end",
  "error",
  "response",
  "workspace-commands",
  "publication-available",
].map((name) => `pi-rpc:${name}`);

function liveScript(now: number): DemoEventStep[] {
  const sessionId = "demo-session-maps";
  const say = (delta: string, delayMs: number): DemoEventStep => ({
    channel: "pi-rpc:text",
    payload: { sessionId, delta },
    delayMs,
  });
  void now;
  return [
    { channel: "pi-rpc:agent-start", payload: { sessionId } },
    {
      channel: "pi-rpc:tool-use",
      payload: {
        sessionId,
        id: "tu-live-1",
        name: "bash",
        input: { command: "npm test -- map/badge" },
      },
      delayMs: 300,
    },
    {
      channel: "pi-rpc:tool-result",
      payload: {
        sessionId,
        toolUseId: "tu-live-1",
        content: "Test Files  1 passed (1)\n     Tests  6 passed (6)",
        isError: false,
        durationMs: 2_100,
      },
      delayMs: 900,
    },
    say("The offline badge now shows ", 300),
    say("“Downloaded 2 days ago” ", 250),
    say("in the map corner. Starting the airplane-mode smoke next.", 250),
  ];
}

export default function baseMock(now: number): DemoMock {
  const list = sessions(now);
  const inventory: RecoverySession[] = list.map((session) => ({
    sessionId: session.rpc,
    cockpitSessionId: session.cockpit,
    context: session.task
      ? { taskPath: session.task, epicId: session.epicId }
      : { epicId: session.epicId },
  }));
  const bootstrap: RecoveryBootstrap = {
    backendId: "demo-backend",
    workspaceRoot: ROOT,
    lease: { document: 1, workspaceEpoch: 1 },
    checkpoint: null,
  };
  const value = (v: unknown): DemoCommandMock => ({ value: v });
  const shots = screenshots(now);
  return {
    schema: "pivan.demo-mock.v1",
    commands: {
      // Workspace and board
      scan_current_workspace: value(workspace(now)),
      select_workspace_root: value(workspace(now)),
      get_workspace_setup_state: value(setupState),
      check_workspace_template_drift: value(drift),
      read_workspace_directory: value([]),
      read_workspace_file: documents(),
      set_file_watcher_interests: value({ previewOnlyFiles: [], rejectedWorkspaceFiles: [] }),
      // Sessions via the existing frontend-recovery path
      frontend_recovery_begin: value(bootstrap),
      frontend_recovery_inventory: value(inventory),
      frontend_recovery_attach: {
        cases: list.map((session) => ({
          match: { sessionId: session.rpc },
          value: attachment(session),
        })),
      },
      frontend_recovery_save: value(null),
      pi_rpc_task_created_snapshot: value({
        capable: false,
        origin: null,
        acknowledgedSequence: 0,
        receipts: [],
        diagnostics: [],
      }),
      pi_rpc_task_ready: value([]),
      read_session_timing: value({
        lease: "demo",
        revision: 1,
        totals: { idle: 0, wait: 38 * 60_000, stream: 21 * 60_000, tool: 52 * 60_000 },
      }),
      get_tool_boundary_guard_enabled: value(true),
      write_session_timing: value(1),
      pi_rpc_update_session_shell_context: value(null),
      // Accepts the app's session-state probes and context reads (no replies, so the app never
      // shows its "state could not be confirmed" diagnostic for a running demo session).
      pi_rpc_send_raw: value(null),
      pi_rpc_resolve_session_path: value(null),
      // Smoke evidence
      list_task_screenshots: {
        cases: [{ match: { taskPath: MAPS }, value: shots }],
        default: { value: [] },
      },
      read_task_screenshot: {
        cases: shots.map((shot) => ({
          match: { name: shot.name },
          value: screenshotDataUrl(shot.name.replace(".png", "").split("-").join(" ")),
        })),
      },
      // Quiet background facts
      append_state_log_line: value(null),
      get_memory_snapshot: { error: "Memory sampling is not shown in demo mode" },
      get_storage_usage: value(storage(now)),
      get_workspace_auto_sync: value({ workspaceRoot: ROOT, enabled: false, revision: 1 }),
      get_workspace_git_background: value(gitBackground(now)),
      list_all_git_changes: value(gitStatus()),
      observe_git_comparison: value(comparison(now)),
      read_git_comparison_file: {
        // The app sends the whole entry; match it exactly so each file shows its own diff.
        cases: [...BRANCH_ENTRIES, ...LOCAL_ENTRIES].map((entry) => ({
          match: { entry },
          value: comparisonContent(entry.path),
        })),
        default: { error: "No comparison content for this file in the demo workspace" },
      },
      cleanup_stale_dev_processes: value({
        disabled: true,
        stoppedGroupCount: 0,
        skippedGroupCount: 0,
        reclaimedRssKb: 0,
        errors: [],
        summary: "Disabled in demo mode",
      }),
      start_task_retention_scheduler: value(null),
      stop_task_retention_scheduler: value(null),
      task_start_pending: value([]),
      task_create_session_pending: value([]),
      task_successor_operation: {
        cases: [{ match: { operation: "pending" }, value: [] }],
      },
      record_local_ci_history_error: value(null),
    },
    channels: [
      ...PI_CHANNELS,
      "file-changed",
      "directory-changed",
      "git-metadata-changed",
      "file-watcher-failed",
      "workspace-git-background",
      "ci-monitor:snapshot",
      "remote-ci-monitor:snapshot",
      "remote-ci-notification:session",
      "show-about",
      "pi-auth-event",
    ],
    scripts: { "live-session": liveScript(now) },
  };
}
