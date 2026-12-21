import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { openUrl } from "@tauri-apps/plugin-opener";
import { readWorkspaceFile } from "../services/workspace";
import { sessionConnecting, toolUseEnded } from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import { createTestStore, makeWorkspaceSummary } from "./factories";
import { cockpitRpcId, makeCockpitStore, renderTaskCockpit } from "./factories/taskCockpit";
import { qualifyingDuration, qualifyingResultBytes } from "./factories/cockpitIndicatorCutoffs";

const shell = await vi.hoisted(async () =>
  (await import("./factories/piSessionShellMocks")).createPiSessionShellMock(),
);
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));
const workspace = await vi.hoisted(async () =>
  (await import("./factories/workspaceMocks")).createWorkspaceMocks({
    readWorkspaceFile: async (path) => `disk:${path}`,
  }),
);
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  ...workspace.mocks,
  listTaskScreenshots: async () => [],
}));

beforeEach(() => {
  vi.clearAllMocks();
  workspace.reset();
});

function openActivity(activityLog: PiRpcActivityEntry[] = [], workspaceRoot?: string) {
  const store = makeCockpitStore({
    session: { activityLog },
    state: workspaceRoot
      ? {
          workspace: {
            ...createTestStore().getState().workspace,
            summary: makeWorkspaceSummary({ root: workspaceRoot }),
          },
        }
      : undefined,
  });
  return renderTaskCockpit(store);
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("keeps the mounted inline diff and raw activity stable through unrelated traffic", () => {
  const { store } = openActivity();
  fireEvent.click(button("Debug"));
  expect(screen.getByLabelText("Write/Edit 0")).toBeInTheDocument();
  const filePath = "/ws/src/guard-inline.ts";
  act(() =>
    store.dispatch(
      toolUseEnded({
        sessionId: cockpitRpcId,
        toolUseId: "guard-edit",
        toolName: "edit",
        content: "edit complete",
        isError: false,
        filePath,
        diffPayload: { before: "const beforeGuard = true;", after: "const afterGuard = true;" },
      }),
    ),
  );
  fireEvent.click(screen.getByLabelText("Write/Edit 1"));
  const result = () => screen.getByTestId("task-cockpit-tool-call-result-scroll");
  const rawActivity = store.getState().piRpc.sessions[cockpitRpcId].activityLog;
  const snapshot = store.getState();
  for (const step of ["before", "after"]) {
    if (step === "after") act(() => store.dispatch(sessionConnecting("unrelated")));
    expect(result()).toHaveTextContent(filePath);
    expect(result()).toHaveTextContent("beforeGuard");
    expect(result()).toHaveTextContent("afterGuard");
    expect(store.getState().piRpc.sessions[cockpitRpcId].activityLog).toBe(rawActivity);
  }
  expect(store.getState()).not.toBe(snapshot);
});

it("inspects the exact Indicators result in Debug, retaining streamed input and boundary failure", () => {
  const error =
    "Blocked by Pivan tool boundary: this tool call targets a broad or macOS app-data/privacy root (/Users/example/Library).";
  const command = 'ls "/Users/example/Library/Application Support"';
  const { container, store } = openActivity([
    {
      type: "tool-call-streaming",
      id: "blocked",
      name: "bash",
      partialArgs: JSON.stringify({ command }),
      ts: 1,
    },
    {
      type: "tool-result",
      toolUseId: "blocked",
      toolName: "bash",
      content: error,
      isError: true,
      ts: 2,
    },
    { type: "tool-use", id: "large", name: "bash", input: { command: "npm test" }, ts: 3 },
    {
      type: "tool-result",
      toolUseId: "large",
      toolName: "bash",
      content: "x".repeat(qualifyingResultBytes()),
      isError: false,
      durationMs: qualifyingDuration(1000),
      ts: 8000,
    },
  ]);
  for (const [label, id, summary] of [
    [/Inspect bash in AI Trace/, "tool:large", "npm test"],
    [/Inspect wasted bash in AI Trace/, "tool:blocked", command],
  ] as const) {
    fireEvent.click(button("Indicators"));
    expect(screen.queryByRole("heading", { name: "AI Trace" })).toBeNull();
    const list = screen.getByLabelText(
      id === "tool:blocked" ? "Wasted Pi RPC tool calls" : "Largest exact Pi RPC tool results",
    );
    fireEvent.click(within(list).getByRole("button", { name: label }));
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("ai");
    expect(screen.getByRole("heading", { name: "AI Trace" })).toBeVisible();
    const item = container.querySelector("[data-ai-item-id]");
    expect(item).toHaveAttribute("data-ai-item-id", id);
    expect(item).toHaveTextContent(summary);
    if (id === "tool:blocked") expect(item).toHaveTextContent(error);
  }
});

it.each([
  ["source", "/ws/src/App.tsx", "App.tsx", MIN_LARGEST_FILE_READ_BYTES],
  ["command", "/ws/.agents/commands/rh-task-state.md", "rh-task-state", 20],
  ["pivan file", "/ws/epics/E0013-work/T0090-task/kanban.json", "kanban.json", 2],
] as const)("opens a %s Indicators read as a project file", async (kind, file, label, bytes) => {
  const { store } = openActivity(
    [
      {
        type: "tool-result",
        toolUseId: "read",
        toolName: "read",
        filePath: file,
        exactResultBytes: bytes,
        content: "",
        isError: false,
        ts: 1,
      },
    ],
    "/ws",
  );
  fireEvent.click(button("Indicators"));
  const source = screen.getByRole("heading", { name: "Largest files read" }).closest("section")!;
  const widget =
    kind === "source"
      ? source
      : screen.getByRole("heading", { name: "Context files read" }).closest("section")!;
  const open = within(widget).getByRole("button", { name: `Open ${label}` });
  if (kind !== "source") {
    expect(within(widget).getByText(kind)).toBeVisible();
    expect(source).not.toHaveTextContent(label);
  }
  const metadata = open
    .closest(".cockpit-read-file-row")!
    .querySelector<HTMLElement>(".cockpit-read-file-meta")!;
  expect(within(metadata).queryByRole("button")).toBeNull();
  fireEvent.click(metadata);
  expect(readWorkspaceFile).not.toHaveBeenCalled();
  fireEvent.click(open);
  await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith(file));
  expect(Object.values(store.getState().tabs.byId)).toContainEqual(
    expect.objectContaining({ path: file, kind: "project-file" }),
  );
});

it.each([
  ["[external](https://example.test)", "external", "https://example.test"],
  [
    "PR merged: https://example.test/pull/64.",
    "https://example.test/pull/64",
    "https://example.test/pull/64",
  ],
  ["[workspace](docs/readme.md)", "workspace", "/ws/docs/readme.md"],
  ["[file](file:///ws/README.md)", "file", "/ws/README.md"],
])(
  "routes %s from the taskless Latest preview and leaves unsafe links inert",
  async (delta, label, target) => {
    const web = target.startsWith("https:");
    const { store } = openActivity(
      [{ type: "text", delta: `${delta} and [unsafe](javascript:alert(1))`, ts: 1 }],
      web ? undefined : "/ws",
    );
    fireEvent.click(button("Debug"));
    const unsafe = screen.getByText("unsafe");
    expect(unsafe.tagName).toBe("SPAN");
    expect(screen.queryByRole("button", { name: "unsafe" })).toBeNull();
    fireEvent.click(unsafe);
    expect(openUrl).not.toHaveBeenCalled();
    expect(readWorkspaceFile).not.toHaveBeenCalled();

    const link = button(label);
    expect(link).toHaveClass("pi-markdown-link-button");
    fireEvent.click(link);
    if (web) await waitFor(() => expect(openUrl).toHaveBeenCalledWith(target));
    else {
      await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith(target));
      expect(Object.values(store.getState().tabs.byId)).toContainEqual(
        expect.objectContaining({ path: target, kind: "project-file" }),
      );
    }
  },
);
