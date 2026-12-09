import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { renderHookWithProviders, renderWithProviders } from "./test-utils";
import {
  workspaceSlice,
  workspaceLoaded,
  storageUsageReceived,
} from "../features/workspace/state/workspaceSlice";
import { StorageUsageFooter } from "../features/workspace/ui/StorageUsageFooter";
import { useStorageUsage } from "../features/workspace/hooks/useStorageUsage";
import { getStorageUsage, type StorageUsageSnapshot } from "../services/storageUsage";

vi.mock("../services/storageUsage", () => ({ getStorageUsage: vi.fn() }));
const read = vi.mocked(getStorageUsage);
function snapshot(overrides: Partial<StorageUsageSnapshot> = {}): StorageUsageSnapshot {
  const row = { allocatedBytes: 0, status: "complete", issues: 0 } as const;
  return {
    workspaceRoot: "/fixture/A",
    generation: 1,
    observedAt: Date.now(),
    refreshing: false,
    stale: false,
    durationMs: 5,
    scratchDefinition: "physical-v1",
    categories: [row, row, row, row, row, row],
    error: null,
    ...overrides,
  };
}
function storeWithRoot(root = "/fixture/A") {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root })));
  return store;
}
function receive(
  store: ReturnType<typeof createTestStore>,
  value: StorageUsageSnapshot | null,
  error: string | null = null,
) {
  store.dispatch(storageUsageReceived({ root: "/fixture/A", snapshot: value, error }));
}
const settle = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};
beforeEach(() => {
  vi.useFakeTimers();
  read.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const labels = [
  "Main repos",
  "Worktrees",
  "Task files",
  "Artifacts",
  "Disposable scratches",
  "Other scratches",
];
const tempLabel = "System temp (Pivan)";
const tempScope =
  "Pivan items and the Node compile cache in the system temp folder that scheduled cleanup covers. Other temp files are not counted.";
const displayedLabels = () =>
  screen.getAllByRole("term").map((row) => row.querySelector("span")?.textContent);
const categoryDefinition = (label: string) =>
  screen
    .getByText(label, { selector: "dt span" })
    .closest(".storage-usage-row")!
    .querySelector("dd")!;

describe("storage footer facts", () => {
  it("sorts and scales System temp independently of scratch compatibility, with accessible scope", () => {
    const store = storeWithRoot();
    const used = { allocatedBytes: 8192, status: "complete", issues: 0 } as const;
    const main = { ...used, allocatedBytes: 4096 };
    const value = snapshot({
      scratchDefinition: undefined,
      categories: [main, main, main, main, main, main, used],
    });
    receive(store, value);
    renderWithProviders(<StorageUsageFooter />, { store });
    const temp = categoryDefinition(tempLabel);
    expect(displayedLabels()).toEqual([tempLabel, ...labels]);
    expect(temp.closest(".storage-usage-row")).toHaveAttribute("title", tempScope);
    expect(temp).toHaveAttribute("aria-label", `${tempLabel}: 8 KiB, ${tempScope}`);
    expect(temp.querySelector<HTMLElement>(".storage-usage-fill")!.style.width).toBe("100%");
    expect(
      categoryDefinition("Main repos").querySelector<HTMLElement>(".storage-usage-fill")!.style
        .width,
    ).toBe("50%");
    expect(categoryDefinition("Other scratches")).toHaveTextContent("Not measured");
    const refused: StorageUsageSnapshot["categories"][number] = {
      allocatedBytes: null,
      status: "unavailable",
      issues: 1,
      reasons: ["unsafe-or-unreadable"],
    };
    act(() =>
      receive(store, { ...value, categories: [main, main, main, main, main, main, refused] }),
    );
    expect(temp).toHaveAttribute(
      "aria-label",
      `${tempLabel}: Not measured, Unsafe / unreadable, ${tempScope}`,
    );
    expect(temp.querySelector(".storage-usage-track")).toHaveClass("storage-usage-unknown");
  });
  it("projects decreasing native scratch values, preserving evidence and passive compact output", () => {
    const store = storeWithRoot();
    const before = snapshot();
    before.categories[4] = { allocatedBytes: 40960, status: "complete", issues: 0 };
    before.categories[5] = { allocatedBytes: 16384, status: "complete", issues: 0 };
    receive(store, before);
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    expect(displayedLabels().slice(0, 2)).toEqual([labels[4], labels[5]]);
    const after = {
      ...before,
      observedAt: Date.now() + 300_000,
      categories: [...before.categories],
    };
    after.categories[4] = { allocatedBytes: 0, status: "complete", issues: 0 };
    act(() => receive(store, after as StorageUsageSnapshot));
    expect(categoryDefinition(labels[4])).toHaveTextContent("0 B");
    expect(categoryDefinition(labels[5])).toHaveTextContent("16 KiB");
    expect(displayedLabels()[0]).toBe(labels[5]);
    expect(
      categoryDefinition(labels[5]).querySelector<HTMLElement>(".storage-usage-fill")!.style.width,
    ).toBe("100%");
    expect(view.container.querySelectorAll("dt small")).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });
  it("keeps six plain labels and values passive without hints while preserving accessible warnings", () => {
    const store = storeWithRoot();
    const value = snapshot();
    value.categories[0] = {
      allocatedBytes: 2048,
      status: "partial",
      issues: 1,
      observedAt: Date.now() - 12 * 3_600_000,
      retained: true,
      stale: true,
      reasons: ["resource-bound", "shared-links-uncertain"],
      provenance: {
        version: 1,
        oldestAt: Date.now() - 12 * 3_600_000,
        newestAt: Date.now(),
        dueAt: Date.now(),
        roots: 2,
        unknownRoots: 0,
        reusedRoots: 2,
        historicalRoots: 1,
        clockUncertain: true,
      },
    };
    receive(store, value);
    const before = store.getState();
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    expect(
      view.container.querySelectorAll("details, summary, p, .storage-category-help"),
    ).toHaveLength(0);
    for (const label of labels) {
      const term = screen.getByText(label, { selector: "dt span" });
      expect(term).not.toHaveAttribute("title");
      fireEvent.mouseEnter(term);
      fireEvent.focus(term);
      fireEvent.click(term);
      const definition = categoryDefinition(label);
      const value = definition.querySelector(".storage-usage-value")!;
      expect(value).not.toHaveAttribute("title");
      expect(definition).not.toHaveAttribute("aria-description");
      fireEvent.mouseEnter(value);
      fireEvent.focus(value);
      fireEvent.click(value);
      expect(value).not.toHaveAttribute("title");
      expect(definition).not.toHaveAttribute("aria-description");
    }
    const main = categoryDefinition("Main repos");
    expect(main).toHaveAttribute("aria-label", expect.stringContaining("Resource limit"));
    expect(main).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Mixed-time shared allocation uncertainty"),
    );
    expect(main).not.toHaveAttribute("aria-description");
    expect(view.container.textContent).not.toMatch(/remeasurement|reclaimable|Historical cache/);
    expect(store.getState()).toBe(before);
    expect(read).not.toHaveBeenCalled();
  });
  it.each(["retained", "partial", "row-stale", "snapshot-stale"] as const)(
    "omits all six %s captions without replacing text or changing facts, values, bars or hints",
    (quality) => {
      const store = storeWithRoot();
      const value = snapshot({ stale: quality === "snapshot-stale" });
      const bytes = [1024, 4096, 2048, 0, 512, 256];
      value.categories = bytes.map((allocatedBytes, index) => ({
        allocatedBytes,
        status: quality === "partial" ? "partial" : "complete",
        issues: 1,
        observedAt: Date.now() - (index + 1) * 60_000,
        attemptedAt: Date.now(),
        retained: quality === "retained",
        stale: quality === "retained" || quality === "row-stale",
        reasons: ["time-budget"],
      })) as StorageUsageSnapshot["categories"];
      receive(store, value);
      const before = store.getState();
      const serialized = JSON.stringify(before);
      const view = renderWithProviders(<StorageUsageFooter />, { store });
      expect(view.container.querySelector(".storage-usage-status")).toBeEmptyDOMElement();
      expect(view.container.querySelectorAll("dt small")).toHaveLength(0);
      expect(displayedLabels()).toEqual([
        labels[1],
        labels[2],
        labels[0],
        labels[4],
        labels[5],
        labels[3],
        tempLabel,
      ]);
      const values = ["1 KiB", "4 KiB", "2 KiB", "0 B", "512 B", "256 B"];
      for (const [index, label] of labels.entries()) {
        const definition = categoryDefinition(label);
        const diagnostic =
          quality === "retained" ? "Retained" : quality === "partial" ? "Partial" : "Stale";
        expect(definition).toHaveAttribute(
          "aria-label",
          `${label}: ${values[index]}, ${diagnostic}, Time limit`,
        );
        expect(definition.querySelector(".storage-usage-value")).toHaveTextContent(values[index]);
        expect(definition.closest(".storage-usage-row")!.textContent).toBe(
          `${label}${values[index]}`,
        );
        fireEvent.mouseEnter(definition);
        fireEvent.focus(definition);
        fireEvent.click(definition);
        expect(definition.querySelector(".storage-usage-value")).not.toHaveAttribute("title");
        expect(definition).not.toHaveAttribute("aria-description");
        expect(definition.querySelector(".storage-usage-track")).toHaveClass(
          "storage-usage-incomplete",
        );
        expect(definition.querySelector(".storage-usage-track")).not.toHaveClass(
          "storage-usage-unknown",
        );
        expect(definition.querySelector<HTMLElement>(".storage-usage-fill")!.style.width).toBe(
          `${(bytes[index] / 4096) * 100}%`,
        );
      }
      expect(store.getState()).toBe(before);
      expect(JSON.stringify(before)).toBe(serialized);
      expect(store.getState().workspace.storageUsage.snapshot!.categories).toBe(value.categories);
      expect(read).not.toHaveBeenCalled();
    },
  );
  it("preserves non-target heading statuses without replacing suppressed stale output", () => {
    const store = storeWithRoot();
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    const headingStatus = () => view.container.querySelector(".storage-usage-status")!;
    expect(headingStatus()).toHaveTextContent("Measuring…");
    const unknown = snapshot();
    unknown.categories = unknown.categories.map(() => ({
      allocatedBytes: null,
      status: "unavailable",
      issues: 1,
    })) as StorageUsageSnapshot["categories"];
    act(() => receive(store, { ...unknown, refreshing: true }));
    expect(headingStatus()).toHaveTextContent("Measuring…");
    act(() => receive(store, unknown));
    expect(headingStatus()).toHaveTextContent("Not measured");
    act(() => receive(store, null, "unavailable"));
    expect(headingStatus()).toHaveTextContent("Unavailable");
    act(() => receive(store, snapshot({ refreshing: true })));
    expect(headingStatus()).toHaveTextContent("Refreshing…");
    act(() => receive(store, snapshot({ stale: true, refreshing: true })));
    expect(headingStatus()).toBeEmptyDOMElement();
    expect(view.container.querySelectorAll("dt small")).toHaveLength(0);
    for (const label of labels)
      expect(categoryDefinition(label)).toHaveAttribute("aria-label", `${label}: 0 B, Stale`);
    act(() => receive(store, snapshot()));
    expect(headingStatus()).toBeEmptyDOMElement();
    expect(view.container.querySelectorAll("dt small")).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
  });
  it("keeps sorted values free of age hints across interactions and snapshot changes", () => {
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const now = Date.now();
    const store = storeWithRoot();
    const value = snapshot();
    value.categories = [1, 6, 2, 5, 3, 4].map((allocatedBytes, index) => ({
      allocatedBytes,
      status: "complete",
      issues: 0,
      observedAt: now - (index + 1) * 60_000,
      attemptedAt: now,
      retained: index === 0,
    })) as StorageUsageSnapshot["categories"];
    receive(store, value);
    const before = store.getState();
    renderWithProviders(<StorageUsageFooter />, { store });
    for (const [index, label] of labels.entries()) {
      const definition = categoryDefinition(label);
      const displayed = definition.querySelector(".storage-usage-value")!;
      expect(displayed).toHaveTextContent(`${value.categories[index].allocatedBytes} B`);
      expect(displayed).not.toHaveAttribute("title");
      expect(definition).not.toHaveAttribute("aria-description");
      fireEvent.mouseEnter(displayed);
      fireEvent.focus(displayed);
      fireEvent.click(displayed);
      expect(displayed).not.toHaveAttribute("title");
      expect(definition).not.toHaveAttribute("aria-description");
    }
    vi.setSystemTime(now + 60_000);
    fireEvent.mouseEnter(categoryDefinition("Main repos").querySelector(".storage-usage-value")!);
    expect(
      categoryDefinition("Main repos").querySelector(".storage-usage-value"),
    ).not.toHaveAttribute("title");
    expect(store.getState()).toBe(before);
    expect(read).not.toHaveBeenCalled();
    const update = snapshot({ generation: 2 });
    update.categories[0] = {
      allocatedBytes: 1,
      status: "complete",
      issues: 0,
      observedAt: now + 60_000,
    };
    act(() => receive(store, update));
    for (const label of labels) {
      expect(categoryDefinition(label).querySelector(".storage-usage-value")).not.toHaveAttribute(
        "title",
      );
      expect(categoryDefinition(label)).not.toHaveAttribute("aria-description");
    }
  });
  it("omits age hints while preserving legacy fallback and unknown observations", () => {
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const now = Date.now();
    const store = storeWithRoot();
    const value = snapshot({ observedAt: now - 3_600_000 });
    value.categories[0] = { allocatedBytes: 0, status: "complete", issues: 0 };
    value.categories[1] = { allocatedBytes: 0, status: "partial", issues: 1 };
    value.categories[2] = { allocatedBytes: 1, status: "complete", issues: 0, observedAt: null };
    value.categories[3] = { allocatedBytes: 1, status: "complete", issues: 0, observedAt: NaN };
    value.categories[4] = {
      allocatedBytes: 1,
      status: "complete",
      issues: 0,
      observedAt: Infinity,
    };
    value.categories[5] = {
      allocatedBytes: 1,
      status: "complete",
      issues: 0,
      observedAt: now + 60_000,
    };
    receive(store, value);
    renderWithProviders(<StorageUsageFooter />, { store });
    expect(categoryDefinition("Main repos")).toHaveAttribute("aria-label", "Main repos: 0 B");
    expect(categoryDefinition("Worktrees")).toHaveAttribute(
      "aria-label",
      "Worktrees: Not measured",
    );
    expect(categoryDefinition("Task files")).toHaveAttribute(
      "aria-label",
      "Task files: Not measured",
    );
    for (const label of labels) {
      expect(categoryDefinition(label).querySelector(".storage-usage-value")).not.toHaveAttribute(
        "title",
      );
      expect(categoryDefinition(label)).not.toHaveAttribute("aria-description");
    }
  });
  it("omits hints for historical and invalid timestamps and across workspace changes", () => {
    vi.setSystemTime(new Date("2026-01-05T12:00:00Z"));
    const now = Date.now();
    const store = storeWithRoot();
    const value = snapshot();
    value.categories[0] = {
      allocatedBytes: 0,
      status: "complete",
      issues: 0,
      observedAt: now - 86_400_000,
    };
    value.categories[1] = {
      allocatedBytes: 1,
      status: "complete",
      issues: 0,
      observedAt: now - 172_800_000,
    };
    value.categories[2] = { allocatedBytes: 2, status: "complete", issues: 0, observedAt: -1 };
    value.categories[3] = {
      allocatedBytes: 3,
      status: "complete",
      issues: 0,
      observedAt: 8.64e15 + 1,
    };
    receive(store, value);
    renderWithProviders(<StorageUsageFooter />, { store });
    for (const label of labels) {
      expect(categoryDefinition(label).querySelector(".storage-usage-value")).not.toHaveAttribute(
        "title",
      );
      expect(categoryDefinition(label)).not.toHaveAttribute("aria-description");
    }
    act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture/B" }))));
    for (const label of labels) {
      expect(categoryDefinition(label).querySelector(".storage-usage-value")).not.toHaveAttribute(
        "title",
      );
      expect(categoryDefinition(label)).not.toHaveAttribute("aria-description");
      expect(categoryDefinition(label)).toHaveAttribute("aria-label", `${label}: Not measured`);
    }
    expect(read).not.toHaveBeenCalled();
  });
  it("sorts numeric bytes across units and qualities without losing category associations", () => {
    const store = storeWithRoot();
    const value = snapshot();
    value.categories = [
      { allocatedBytes: 24.8 * 1024 ** 3, status: "complete", issues: 0 },
      { allocatedBytes: 102.1 * 1024 ** 3, status: "complete", issues: 0 },
      { allocatedBytes: 126.4 * 1024 ** 2, status: "complete", issues: 0 },
      { allocatedBytes: 458.5 * 1024 ** 2, status: "complete", issues: 0 },
      { allocatedBytes: 48.2 * 1024 ** 3, status: "complete", issues: 0 },
      { allocatedBytes: 38.7 * 1024 ** 3, status: "partial", issues: 1 },
    ];
    value.categories.forEach((row, index) => {
      row.allocatedBytes = Math.round(row.allocatedBytes!);
      row.observedAt = 1000;
      if ([0, 1, 4].includes(index)) row.retained = true;
    });
    value.categories[3].stale = true;
    value.categories[5].reasons = ["entry-budget"];
    receive(store, value);
    renderWithProviders(<StorageUsageFooter />, { store });
    expect(displayedLabels()).toEqual([
      "Worktrees",
      "Disposable scratches",
      "Other scratches",
      "Main repos",
      "Artifacts",
      "Task files",
      tempLabel,
    ]);
    for (const [index, label] of labels.entries()) {
      const definition = categoryDefinition(label);
      const row = value.categories[index];
      const expectedWidth = (row.allocatedBytes! / value.categories[1].allocatedBytes!) * 100;
      expect(
        parseFloat(definition.querySelector<HTMLElement>(".storage-usage-fill")!.style.width),
      ).toBeCloseTo(expectedWidth);
      expect(definition.getAttribute("aria-label")).toMatch(new RegExp(`^${label}: `));
      expect(definition.querySelector(".storage-usage-track")).not.toHaveClass(
        "storage-usage-unknown",
      );
    }
    expect(categoryDefinition("Main repos")).toHaveAttribute(
      "aria-label",
      "Main repos: 24.8 GiB, Retained",
    );
    expect(categoryDefinition("Artifacts")).toHaveAttribute(
      "aria-label",
      "Artifacts: 458.5 MiB, Stale",
    );
    expect(categoryDefinition("Other scratches")).toHaveAttribute(
      "aria-label",
      "Other scratches: 38.7 GiB, Partial, Entry limit",
    );
    expect(read).not.toHaveBeenCalled();
  });
  it("uses underlying bytes before rounded text, stable ties, and reprojects facts without mutation or navigation", () => {
    const store = storeWithRoot();
    store.dispatch(workspaceSlice.actions.projectSelectedPathSet("/fixture/A/readme"));
    const value = snapshot();
    value.categories = [1024, 1025, 2048, 2048, 0, 0].map((allocatedBytes) => ({
      allocatedBytes,
      status: "complete",
      issues: 0,
    })) as StorageUsageSnapshot["categories"];
    receive(store, value);
    const before = store.getState();
    const serialized = JSON.stringify(before);
    const tuple = before.workspace.storageUsage.snapshot!.categories;
    renderWithProviders(<StorageUsageFooter />, { store });
    expect(displayedLabels()).toEqual([
      labels[2],
      labels[3],
      labels[1],
      labels[0],
      labels[4],
      labels[5],
      tempLabel,
    ]);
    expect(within(categoryDefinition("Main repos")).getByText("1 KiB")).toBeInTheDocument();
    expect(within(categoryDefinition("Worktrees")).getByText("1 KiB")).toBeInTheDocument();
    expect(store.getState()).toBe(before);
    expect(JSON.stringify(before)).toBe(serialized);
    expect(value.categories).toBe(tuple);
    const update = snapshot({ generation: 2 });
    update.categories[5] = { allocatedBytes: 4096, status: "complete", issues: 0 };
    act(() => receive(store, update));
    expect(displayedLabels()).toEqual([labels[5], ...labels.slice(0, 5), tempLabel]);
    expect(tuple.map((row) => row.allocatedBytes)).toEqual([1024, 1025, 2048, 2048, 0, 0]);
    expect(store.getState().workspace.storageUsage.snapshot!.categories).toBe(update.categories);
    expect(store.getState().workspace.directoryEntries).toBe(before.workspace.directoryEntries);
    expect(store.getState().workspace.expandedPaths).toBe(before.workspace.expandedPaths);
    expect(store.getState().workspace.projectSelectedPath).toBe(
      before.workspace.projectSelectedPath,
    );
    expect(read).not.toHaveBeenCalled();
  });
  it.each([null, undefined, -1, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, 1.5])(
    "puts invalid or absent bytes %s after observed zero with canonical unknown ties",
    (allocatedBytes) => {
      const store = storeWithRoot();
      const value = snapshot();
      value.categories[0] = {
        allocatedBytes: allocatedBytes as number | null,
        status: "complete",
        issues: 0,
        observedAt: 1000,
      };
      value.categories[1] = { allocatedBytes: 0, status: "partial", issues: 1 };
      value.categories[2] = { allocatedBytes: 0, status: "partial", issues: 1, observedAt: 1000 };
      value.categories[3] = {
        allocatedBytes: 4096,
        status: "partial",
        issues: 1,
        observedAt: null,
      };
      value.categories[4] = { allocatedBytes: 1, status: "complete", issues: 0 };
      value.categories[5] = { allocatedBytes: null, status: "unavailable", issues: 1 };
      receive(store, value);
      renderWithProviders(<StorageUsageFooter />, { store });
      expect(displayedLabels()).toEqual([
        labels[4],
        labels[2],
        labels[0],
        labels[1],
        labels[3],
        labels[5],
        tempLabel,
      ]);
      expect(categoryDefinition("Task files")).toHaveAttribute(
        "aria-label",
        "Task files: 0 B, Partial",
      );
      expect(
        categoryDefinition("Task files").querySelector(".storage-usage-track"),
      ).not.toHaveClass("storage-usage-unknown");
      for (const label of [labels[0], labels[1], labels[3], labels[5]]) {
        expect(categoryDefinition(label)).toHaveAttribute("aria-label", `${label}: Not measured`);
        expect(categoryDefinition(label).querySelector(".storage-usage-track")).toHaveClass(
          "storage-usage-unknown",
        );
      }
    },
  );
  it("keeps bounded progress reasons accessible without restoring explanatory help or triggering work", () => {
    const store = storeWithRoot();
    const value = snapshot();
    value.categories[1] = {
      allocatedBytes: 4096,
      status: "partial",
      issues: 1,
      observedAt: 1,
      reasons: [
        "coverage-pending",
        "verification-pending",
        "filesystem-changed",
        "proof-changed",
        "resource-bound",
      ],
    };
    receive(store, value);
    renderWithProviders(<StorageUsageFooter />, { store });
    expect(
      screen.getByLabelText(
        "Worktrees: 4 KiB, Partial, Estimated coverage in progress, Verifying coverage, Coverage changed; reading incomplete, Scratch proof changed, Resource limit",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("About")).toBeNull();
    expect(screen.queryByText("Incomplete", { exact: true })).not.toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });
  it("shows seven plain rows and leaves System temp unknown in a six-entry snapshot", () => {
    const store = storeWithRoot();
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    expect(screen.getByText("Measuring…")).toBeInTheDocument();
    const footer = within(screen.getByRole("region", { name: "Storage usage estimates" }));
    expect(
      footer.getAllByRole("term").map((row) => row.querySelector("span")?.textContent),
    ).toEqual([
      "Main repos",
      "Worktrees",
      "Task files",
      "Artifacts",
      "Disposable scratches",
      "Other scratches",
      tempLabel,
    ]);
    expect(footer.queryByText("0 B")).not.toBeInTheDocument();
    act(() => receive(store, snapshot()));
    expect(footer.getAllByText("0 B")).toHaveLength(6);
    expect(displayedLabels()).toEqual([...labels, tempLabel]);
    expect(categoryDefinition(tempLabel)).toHaveAttribute(
      "aria-label",
      `${tempLabel}: Not measured, ${tempScope}`,
    );
    expect(categoryDefinition(tempLabel).querySelector(".storage-usage-track")).toHaveClass(
      "storage-usage-unknown",
    );
    expect(footer.getByText("Storage")).toBeInTheDocument();
    expect(footer.queryByText("About")).toBeNull();
    expect(footer.queryByText(/APFS blocks|including recovery data|Bars: largest/)).toBeNull();
    expect(
      view.container.querySelectorAll(".storage-category-help, details, summary"),
    ).toHaveLength(0);
    expect(view.container.querySelector(".storage-usage-help, ul")).toBeNull();
    expect(
      view.container.querySelectorAll(".storage-usage-value[title], dd[aria-description]"),
    ).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
    view.unmount();
  });
  it("distinguishes unknown, partial, large values, failed refresh, stale age and restored data", () => {
    const store = storeWithRoot();
    const value = snapshot();
    value.categories[0] = { allocatedBytes: 1024 ** 4, status: "complete", issues: 0 };
    value.categories[4] = { allocatedBytes: 1024, status: "partial", issues: 2 };
    value.categories[5] = { allocatedBytes: null, status: "unavailable", issues: 1 };
    receive(store, value);
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    expect(screen.getByText("1 TiB")).toBeInTheDocument();
    expect(screen.getByText("1 KiB").parentElement).toHaveAttribute(
      "aria-label",
      "Disposable scratches: 1 KiB, Partial",
    );
    expect(categoryDefinition("Other scratches")).toHaveTextContent("Not measured");
    expect(
      screen.queryByText("Partial", { selector: ".storage-usage-heading span" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Partial", { selector: "dt small" })).not.toBeInTheDocument();
    act(() => receive(store, null, "Transport unavailable"));
    expect(view.container.querySelector(".storage-usage-status")).toBeEmptyDOMElement();
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
    expect(screen.getByText("1 TiB")).toBeInTheDocument();
    expect(categoryDefinition("Main repos")).toHaveAttribute(
      "aria-label",
      "Main repos: 1 TiB, Stale",
    );
    expect(store.getState().workspace.storageUsage.error).toBe("Transport unavailable");
    expect(store.getState().workspace.storageUsage.snapshot).toBe(value);
    act(() => receive(store, snapshot({ stale: true, observedAt: Date.now() - 600_001 })));
    expect(view.container.querySelector(".storage-usage-status")).toBeEmptyDOMElement();
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
    expect(categoryDefinition("Main repos")).toHaveAttribute(
      "aria-label",
      "Main repos: 0 B, Stale",
    );
    act(() => receive(store, snapshot({ refreshing: true })));
    expect(screen.getByText("Refreshing…")).toBeInTheDocument();
    act(() => receive(store, snapshot()));
    expect(screen.getByText("Storage")).toBeInTheDocument();
  });
  it("does not turn a failed first read into zeros and hides absent workspace", () => {
    const store = storeWithRoot();
    receive(store, null, "unavailable");
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getAllByText("Not measured")).toHaveLength(7);
    expect(screen.queryByText("0 B")).not.toBeInTheDocument();
    view.unmount();
    renderWithProviders(<StorageUsageFooter />, { store: createTestStore() });
    expect(
      screen.queryByRole("region", { name: "Storage usage estimates" }),
    ).not.toBeInTheDocument();
  });
  it("uses a finite common scale with outside values, distinct unknown/zero and retained row freshness", () => {
    const store = storeWithRoot();
    const value = snapshot();
    value.categories[0] = {
      allocatedBytes: 4096,
      status: "complete",
      issues: 0,
      observedAt: 1000,
      attemptedAt: 2000,
      attemptStatus: "partial",
      retained: true,
      reasons: ["time-budget"],
    };
    value.categories[1] = {
      allocatedBytes: 1024,
      status: "partial",
      issues: 1,
      observedAt: 2000,
      reasons: ["entry-budget"],
    };
    value.categories[2] = {
      allocatedBytes: null,
      status: "unavailable",
      issues: 1,
      observedAt: null,
      attemptStatus: "unvisited",
    };
    value.categories[3] = { allocatedBytes: 0, status: "complete", issues: 0, observedAt: 2000 };
    value.categories[4] = { allocatedBytes: 0, status: "partial", issues: 1 };
    value.categories[5] = { allocatedBytes: 1, status: "complete", issues: 0, observedAt: 2000 };
    receive(store, value);
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    const tracks = view.container.querySelectorAll(".storage-usage-track");
    const fills = view.container.querySelectorAll<HTMLElement>(".storage-usage-fill");
    expect(fills).toHaveLength(7);
    expect(
      labels.map(
        (label) =>
          categoryDefinition(label).querySelector<HTMLElement>(".storage-usage-fill")!.style.width,
      ),
    ).toEqual(["100%", "25%", "0%", "0%", "0%", "0.0244140625%"]);
    for (const track of tracks) {
      expect(track).toHaveAttribute("aria-hidden", "true");
      expect(track.querySelector(".storage-usage-value")).toBeNull();
      expect(track.nextElementSibling).toHaveClass("storage-usage-value");
    }
    expect(categoryDefinition("Task files").querySelector(".storage-usage-track")).toHaveClass(
      "storage-usage-unknown",
    );
    expect(categoryDefinition("Artifacts").querySelector(".storage-usage-track")).not.toHaveClass(
      "storage-usage-unknown",
    );
    expect(screen.getAllByText("Not measured")).toHaveLength(3);
    const retained = screen.getByText("4 KiB").parentElement!;
    expect(retained).toHaveAttribute("aria-label", "Main repos: 4 KiB, Retained, Time limit");
    expect(store.getState().workspace.storageUsage.snapshot?.categories[0].observedAt).toBe(1000);
    expect(view.container.querySelectorAll("time")).toHaveLength(0);
    expect(view.container.textContent).not.toMatch(
      /\d{1,2}:\d{2}|\d{2}\/\d{2}\/\d{4}|Last attempt|Per-row observation/,
    );
    expect(screen.queryByText("About")).toBeNull();
    expect(view.container.querySelector(".storage-usage-help")).toBeNull();
    expect(
      view.container.querySelectorAll(".storage-category-help, details, summary"),
    ).toHaveLength(0);
    act(() => receive(store, snapshot()));
    expect(Array.from(fills, (fill) => fill.style.width)).toEqual(Array(7).fill("0%"));
  });
  it("does not fabricate measurements from row timestamps or initial partial zeros", () => {
    const store = storeWithRoot();
    const value = snapshot();
    value.categories = value.categories.map(() => ({
      allocatedBytes: 0,
      status: "partial",
      issues: 1,
      observedAt: null,
      reasons: ["time-budget"],
    })) as StorageUsageSnapshot["categories"];
    receive(store, value);
    const view = renderWithProviders(<StorageUsageFooter />, { store });
    expect(screen.getAllByText("Not measured").length).toBeGreaterThanOrEqual(7);
    expect(screen.queryByText("0 B")).not.toBeInTheDocument();
    expect(displayedLabels()).toEqual([...labels, tempLabel]);
    expect(
      Array.from(
        view.container.querySelectorAll<HTMLElement>(".storage-usage-fill"),
        (fill) => fill.style.width,
      ),
    ).toEqual(Array(7).fill("0%"));
  });
  it("never relabels old proof-based retained samples as fresh physical categories", () => {
    const store = storeWithRoot();
    const value = snapshot({ scratchDefinition: undefined });
    value.categories[4] = {
      allocatedBytes: 8192,
      status: "complete",
      issues: 0,
      retained: true,
      observedAt: 1,
    };
    value.categories[5] = { allocatedBytes: 16384, status: "complete", issues: 0, observedAt: 2 };
    receive(store, value);
    renderWithProviders(<StorageUsageFooter />, { store });
    expect(screen.getByLabelText("Disposable scratches: Not measured")).toBeInTheDocument();
    expect(screen.getByLabelText("Other scratches: Not measured")).toBeInTheDocument();
    expect(screen.getAllByText("0 B")).toHaveLength(4);
    act(() => receive(store, { ...value, scratchDefinition: "unknown-future" }));
    expect(screen.getAllByText("Not measured")).toHaveLength(3);
    act(() => receive(store, { ...value, scratchDefinition: "physical-v1" }));
    expect(screen.getByLabelText("Disposable scratches: 8 KiB, Retained")).toBeInTheDocument();
    expect(screen.getByLabelText("Other scratches: 16 KiB")).toBeInTheDocument();
    expect(screen.queryByText("Evidence scratches")).toBeNull();
    expect(screen.queryByText("About")).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
  it("rejects foreign/old generations and preserves tree identity/selection on storage refresh", () => {
    const store = storeWithRoot();
    store.dispatch(
      workspaceSlice.actions.directoryLoaded({
        path: "/fixture/A",
        entries: [{ name: "readme", path: "/fixture/A/readme", isFile: true, isDirectory: false }],
      }),
    );
    store.dispatch(workspaceSlice.actions.projectSelectedPathSet("/fixture/A/readme"));
    store.dispatch(workspaceSlice.actions.expandedPathsSet(["/fixture/A"]));
    const prior = store.getState().workspace;
    receive(store, snapshot({ generation: 3 }));
    receive(store, snapshot({ generation: 1 }));
    receive(store, snapshot({ workspaceRoot: "/fixture/B", generation: 4 }));
    expect(store.getState().workspace.storageUsage.snapshot?.generation).toBe(3);
    expect(store.getState().workspace.directoryEntries).toBe(prior.directoryEntries);
    expect(store.getState().workspace.expandedPaths).toBe(prior.expandedPaths);
    expect(store.getState().workspace.projectSelectedPath).toBe(prior.projectSelectedPath);
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture/B" })));
    expect(store.getState().workspace.storageUsage.snapshot).toBeNull();
  });
});

describe("passive snapshot read lifetime", () => {
  it("has no IO without workspace; reads once per completed interval, independent of pane rendering", async () => {
    const absent = renderHookWithProviders(() => useStorageUsage(), { store: createTestStore() });
    expect(read).not.toHaveBeenCalled();
    absent.unmount();
    let complete!: (value: StorageUsageSnapshot | null) => void;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const store = storeWithRoot();
    const view = renderHookWithProviders(() => useStorageUsage(), { store });
    expect(read).toHaveBeenCalledExactlyOnceWith();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(read).toHaveBeenCalledTimes(1);
    complete(snapshot());
    await settle();
    await act(() => vi.advanceTimersByTimeAsync(4999));
    expect(read).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(read).toHaveBeenCalledTimes(2);
    view.unmount();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("rejects disposed same-root A→B→A reads and retains failures until a successful current read", async () => {
    let old!: (value: StorageUsageSnapshot | null) => void;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          old = resolve;
        }),
    );
    const store = storeWithRoot();
    const view = renderHookWithProviders(() => useStorageUsage(), { store });
    act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture/B" }))));
    await settle();
    read.mockResolvedValueOnce(snapshot({ generation: 3 }));
    act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture/A" }))));
    await settle();
    old(snapshot({ generation: 1 }));
    await settle();
    expect(store.getState().workspace.storageUsage.snapshot?.generation).toBe(3);
    read.mockRejectedValueOnce(new Error("read failed"));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(store.getState().workspace.storageUsage.error).toContain("read failed");
    expect(store.getState().workspace.storageUsage.snapshot?.generation).toBe(3);
    read.mockResolvedValueOnce(snapshot({ generation: 3 }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(store.getState().workspace.storageUsage.error).toBeNull();
    view.unmount();
  });
});
