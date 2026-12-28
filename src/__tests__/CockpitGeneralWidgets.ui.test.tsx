import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CockpitGeneralWidgets } from "../features/cockpit/ui/CockpitGeneralWidgets";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import { EMPTY_PI_SESSION_STATUS_SNAPSHOT } from "../shared/piSessionStatus";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import {
  belowDuration,
  expectedSizeLabel,
  qualifyingDuration,
  qualifyingResultBytes,
} from "./factories/cockpitIndicatorCutoffs";

type Result = Extract<PiRpcActivityEntry, { type: "tool-result" }>;
function result(id: string, overrides: Partial<Result> = {}): Result {
  return {
    type: "tool-result",
    toolUseId: id,
    toolName: "bash",
    content: "",
    isError: false,
    ts: 1,
    ...overrides,
  };
}
function read(id: string, filePath: string, exactResultBytes?: number): Result {
  return result(id, { toolName: "read", filePath, exactResultBytes });
}
function compact(
  id: string,
  detail: string,
  extra: Partial<Extract<PiRpcActivityEntry, { type: "compact" }>> = {},
): PiRpcActivityEntry {
  return {
    type: "compact",
    id,
    toolUseId: id,
    title: "Result: bash",
    toolName: "bash",
    originalType: "tool-result",
    detail,
    ts: 0,
    ...extra,
  };
}

function showWidgets(entries: PiRpcActivityEntry[], sessionCost: number | null = null) {
  const onOpenReadFile = vi.fn();
  const widgets = (activity: PiRpcActivityEntry[]) => (
    <CockpitGeneralWidgets
      piRpcActivityLog={activity}
      aiSessionContext={deriveAiSessionContext(activity)}
      piSessionStatusSnapshot={{ ...EMPTY_PI_SESSION_STATUS_SNAPSHOT, sessionCost }}
      workspaceRoot="/ws"
      onOpenReadFile={onOpenReadFile}
      onInspectTool={vi.fn()}
    />
  );
  const view = render(widgets(entries));
  return {
    view,
    update: (next: PiRpcActivityEntry[]) => view.rerender(widgets(next)),
    onOpenReadFile,
  };
}
const totals = (name: string) => screen.getByLabelText(`${name} totals`);

it.each([
  ["unmeasured read", read("unknown", "/ws/src/unknown.ts"), /none have exact size data/],
  [
    "below duration floor",
    result("short", { durationMs: belowDuration() }),
    /none lasted .* or longer/,
  ],
  [
    "below result-size floor",
    result("small", { content: "ok" }),
    /none are .* or larger with exact result-size data/,
  ],
] as const)("General widget wording: %s", (_, entry, wording) => {
  showWidgets([entry]);
  expect(screen.getByText(wording)).toBeVisible();
});

it.each([null, 0])("displays cost %s without inventing timing or context", (cost) => {
  showWidgets([{ type: "status", status: "connected", ts: 1000 }], cost);
  const row = screen.getByLabelText("Session call statistics");
  expect(within(row).getByText("Cost").nextElementSibling).toHaveTextContent(
    cost === 0 ? "$0.00" : "—",
  );
  for (const name of ["Total", "Model wait"])
    expect(within(row).getByText(name).nextElementSibling).toHaveTextContent("—");
  expect(row.querySelector(".cockpit-context-placeholder")).toBeInTheDocument();
  expect(row.querySelector(".cockpit-timing-slice")).toBeNull();
});

it("shows model provider and name separately while retaining the full tooltip", () => {
  const context = deriveAiSessionContext([]);
  const widgets = (currentModel: string | null, currentThinkingLevel: string | null) => (
    <CockpitGeneralWidgets
      piRpcActivityLog={[]}
      aiSessionContext={context}
      piSessionStatusSnapshot={{
        ...EMPTY_PI_SESSION_STATUS_SNAPSHOT,
        currentModel,
        currentThinkingLevel,
      }}
      workspaceRoot={null}
      onOpenReadFile={vi.fn()}
      onInspectTool={vi.fn()}
    />
  );
  const { rerender } = render(widgets(null, null));
  const stats = within(screen.getByRole("region", { name: "Session call statistics" }));
  const value = (label: string) => stats.getByText(label).nextElementSibling;
  expect(value("Model")).toHaveTextContent(/^—$/);
  expect(value("Thinking")).toHaveTextContent(/^—$/);

  for (const unsplit of ["model-only", "/model", "provider/"]) {
    rerender(widgets(unsplit, "off"));
    expect(value("Model")).toHaveTextContent(unsplit);
    expect(value("Model")?.children).toHaveLength(0);
  }

  for (const [full, provider, name] of [
    ["openai-codex/gpt-6.1-terra", "openai-codex", "gpt-6.1-terra"],
    ["provider/family/model", "provider", "family/model"],
    [
      "some-provider/a-very-long-model-name-with-a-version-and-an-extended-suffix",
      "some-provider",
      "a-very-long-model-name-with-a-version-and-an-extended-suffix",
    ],
  ]) {
    rerender(widgets(full, "xhigh"));
    const model = value("Model");
    expect(model).toHaveTextContent(`${provider} ${name}`);
    expect(model).toHaveAttribute("title", full);
    expect(model?.children).toHaveLength(2);
    expect(model?.children[0]).toHaveTextContent(provider);
    expect(model?.children[1]).toHaveTextContent(name);
    expect(model).toBeVisible();
  }
  expect(value("Thinking")).toHaveTextContent(/^xhigh$/);
});

it("groups widgets in the recorded order and keeps an unmeasured file unopenable", () => {
  showWidgets([read("unknown", "/ws/src/unknown.ts")]);
  expect(totals("Largest files read")).toHaveTextContent("1 read size unavailable");
  expect(screen.queryByRole("button", { name: "Open unknown.ts" })).toBeNull();
  for (const [region, names] of [
    [
      "Tool call widgets",
      ["Longest lasting tool calls", "Largest tool results", "Wasted tool calls"],
    ],
    ["Read and file widgets", ["Largest files read", "Context files read"]],
  ] as const) {
    expect(
      within(screen.getByLabelText(region))
        .getAllByRole("heading", { level: 3 })
        .map((node) => node.textContent),
    ).toEqual(names);
  }
});

it.each([false, true])(
  "keeps independent tool denominators and byte totals (qualifying: %s)",
  (qualifying) => {
    showWidgets([
      result("short", { durationMs: belowDuration(), content: "ok" }),
      ...(qualifying
        ? [
            result("eligible", {
              durationMs: qualifyingDuration(),
              content: "x".repeat(qualifyingResultBytes()),
            }),
          ]
        : []),
    ]);
    for (const name of ["Longest lasting tool call", "Largest tool result"])
      expect(totals(name)).toHaveTextContent(qualifying ? "1 of 2 shown" : "0 of 1 shown");
    expect(totals("Largest tool result")).toHaveTextContent(
      qualifying ? `Total ${expectedSizeLabel(qualifyingResultBytes() + 2)}` : "Total 2 B",
    );
  },
);

it("shows every qualifying result with full totals and labels unknown historical sizes honestly", () => {
  const feed = Array.from({ length: 12 }, (_, i) =>
    result(`bash-${i}`, { content: "x".repeat(qualifyingResultBytes(i)) }),
  );
  const { update } = showWidgets(feed);
  expect(totals("Largest tool result")).toHaveTextContent(
    `12 shownTotal ${expectedSizeLabel(12 * qualifyingResultBytes() + 66)}`,
  );
  expect(
    within(screen.getByLabelText("Largest exact Pi RPC tool results")).getAllByRole("button"),
  ).toHaveLength(12);
  update([
    compact("known", "older compacted output preview", {
      exactResultBytes: qualifyingResultBytes(),
    }),
    compact("unknown", "unknown size", { meta: "999 KB" }),
  ]);
  expect(totals("Largest tool result")).toHaveTextContent(
    `1 shownTotal ${expectedSizeLabel(qualifyingResultBytes())}1 session result size unavailable`,
  );
  const list = screen.getByLabelText("Largest exact Pi RPC tool results");
  expect(list).toHaveTextContent("older compacted output preview");
  expect(list).toHaveTextContent(expectedSizeLabel(qualifyingResultBytes()));
});

const missing = (id: string, ts = 1) =>
  result(id, { content: "cat: nope.txt: No such file or directory", isError: true, ts });
const widget = () =>
  screen
    .getByLabelText("Tool call widgets")
    .querySelector<HTMLElement>(".task-cockpit-failed-tools-widget")!;

it("lists wasted calls with their kind, including compact history, and opens them in AI Trace", () => {
  const onInspectTool = vi.fn();
  const activity: PiRpcActivityEntry[] = [
    missing("missing-1", 1),
    result("edit-1", {
      toolName: "edit",
      content: "Could not edit file: a.ts. Could not find the exact text in a.ts.",
      isError: true,
      ts: 2,
    }),
    compact("historic", "old compact command", {
      meta: "bash: foo: command not found",
      isError: true,
      ts: 3,
    }),
    result("ok-1"),
  ];
  render(
    <CockpitGeneralWidgets
      piRpcActivityLog={activity}
      aiSessionContext={deriveAiSessionContext(activity)}
      piSessionStatusSnapshot={EMPTY_PI_SESSION_STATUS_SNAPSHOT}
      workspaceRoot="/ws"
      onOpenReadFile={vi.fn()}
      onInspectTool={onInspectTool}
    />,
  );
  const list = within(widget()).getByLabelText("Wasted Pi RPC tool calls");
  const rows = within(list).getAllByRole("button");
  expect(rows).toHaveLength(3);
  expect(widget()).toHaveTextContent("3 wasted · 75.0% of 4");
  const kinds = within(widget()).getByLabelText("Wasted calls by kind");
  expect(kinds.children).toHaveLength(3);
  fireEvent.click(rows[0]);
  expect(onInspectTool).toHaveBeenCalledWith("historic");
  expect(
    widget().querySelector(
      ".task-cockpit-failed-tool-list details, .task-cockpit-failed-tool-list pre",
    ),
  ).toBeNull();
});

it("collapses long lists and expands them on demand", () => {
  showWidgets(Array.from({ length: 8 }, (_, i) => missing(`m-${i}`, i + 1)));
  const list = () => within(widget()).getByLabelText("Wasted Pi RPC tool calls");
  expect(within(list()).getAllByRole("button", { name: /^Inspect/ })).toHaveLength(5);
  fireEvent.click(within(widget()).getByRole("button", { name: "Show all 8" }));
  expect(within(list()).getAllByRole("button", { name: /^Inspect/ })).toHaveLength(8);
});

it("shows expected non-zero exits only as a muted count, never as a list", () => {
  showWidgets([
    result("tests", { content: "FAIL src/a.test.ts\nCommand exited with code 1", isError: true }),
    result("rg", { content: "Command exited with code 1", isError: true }),
    result("ok"),
  ]);
  expect(within(widget()).queryByLabelText("Wasted Pi RPC tool calls")).toBeNull();
  expect(widget().querySelector(".cockpit-session-widget-count")).toBeNull();
  expect(widget().querySelector(".task-cockpit-waste-expected")).toHaveTextContent(/^2 /);
  expect(widget()).toHaveTextContent("3 tool calls");
});

it("reads clearly with no tool calls and with no wasted calls", () => {
  const { update } = showWidgets([]);
  expect(widget().querySelector(".cockpit-read-files-empty")).toBeInTheDocument();
  expect(widget().querySelector(".cockpit-session-widget-count")).toBeNull();
  update([result("ok-a"), result("ok-b")]);
  expect(widget()).toHaveTextContent("2 tool calls");
  expect(widget().querySelector(".task-cockpit-waste-expected")).toBeNull();
});

it("renders count before exact size on aggregate file rows", () => {
  const app = "/ws/src/App.tsx";
  showWidgets([
    read("first", app, MIN_LARGEST_FILE_READ_BYTES),
    read("second", app, 1000),
    read("third", app, 1000),
    read("other", "/ws/src/Other.tsx", MIN_LARGEST_FILE_READ_BYTES),
  ]);
  expect(totals("Largest files read")).toHaveTextContent(
    `2 shownTotal ${expectedSizeLabel(MIN_LARGEST_FILE_READ_BYTES * 2 + 2000)}`,
  );
  const buttons = within(screen.getByLabelText("Largest files read")).getAllByRole("button");
  expect(buttons.map((row) => row.getAttribute("aria-label"))).toEqual([
    "Open App.tsx",
    "Open Other.tsx",
  ]);
  expect(buttons[0].closest(".cockpit-read-file-row")).toHaveTextContent(
    `3 reads · ${expectedSizeLabel(MIN_LARGEST_FILE_READ_BYTES + 2000)}`,
  );
  expect(buttons[1].closest(".cockpit-read-file-row")).toHaveTextContent(
    `1 read · ${expectedSizeLabel(MIN_LARGEST_FILE_READ_BYTES)}`,
  );
});

it("reorders aggregate Context rows without changing the adjacent file list", () => {
  const skill = "/ws/.agents/skills/aggregate/SKILL.md";
  const command = "/ws/.agents/commands/single.md";
  const plan = "/ws/epics/E0005-pivan/T1135-sort/plan.md";
  const size = (bytes: number) => ({ lines: 1, chars: bytes, bytes, label: `${bytes} B` });
  const contextRead = (id: string, filePath: string, bytes: number) =>
    result(id, { filePath, toolName: "read", readSize: size(bytes) });
  const activity = [
    contextRead("a", skill, 700),
    contextRead("b", skill, 700),
    contextRead("c", command, 1200),
    contextRead("plan", plan, 100),
    compact("c", "legacy read", {
      toolName: "read",
      filePath: command,
      readSize: size(1200),
      ts: 1,
    }),
  ];
  const { view, update, onOpenReadFile } = showWidgets(activity);
  const rows = () => [
    ...view.container.querySelectorAll(".task-cockpit-skills-widget .task-cockpit-skill-row"),
  ];
  const names = () =>
    rows().map((row) => row.querySelector(".cockpit-read-file-name")?.textContent);
  expect(names()).toEqual(["aggregate", "single", "plan.md"]);
  expect(rows()[0]).toHaveTextContent(/2 reads.*1.4 KB/);
  expect(rows()[1]).toHaveTextContent("1 read");
  expect(totals("Context files read")).toHaveTextContent(/3 items.*Total 2.6 KB/);
  const adjacent = view.container.querySelector(".task-cockpit-largest-files-widget")?.textContent;
  update([...activity, contextRead("d", command, 400)]);
  expect(names()).toEqual(["single", "aggregate", "plan.md"]);
  expect(rows()[0]).toHaveTextContent(/2 reads.*1.6 KB/);
  expect(totals("Context files read")).toHaveTextContent(/3 items.*Total 3.0 KB/);
  expect(view.container.querySelector(".task-cockpit-largest-files-widget")?.textContent).toBe(
    adjacent,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open single" }));
  expect(onOpenReadFile).toHaveBeenCalledExactlyOnceWith(command);
});
