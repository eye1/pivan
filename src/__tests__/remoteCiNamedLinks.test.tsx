import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { branchSnapshot, describeIndicator, protectedBranch } from "./factories/branchHealth";
import { openIndicatorDetails } from "./test-utils";
import type { ProtectedBranchCi } from "../shared/monitoring";

const url = "https://github.com/example/source/actions/runs/10";
function fixture() {
  const parent = {
    scope: "workflow:2",
    name: "Custom Pipeline Factory CI",
    state: "passed" as const,
    revision: "a".repeat(40),
    runId: 10,
    attempt: 1,
    url,
  };
  return protectedBranch({
    state: "passed",
    failures: {},
    outcomes: {
      "workflow:2": parent,
      ...Object.fromEntries(
        Array.from({ length: 6 }, (_, i) => [
          `required:CPF ${i}:15368`,
          {
            ...parent,
            scope: `required:CPF ${i}:15368`,
            name: `CPF ${i}`,
            url: `${url}/job/${100 + i}`,
          },
        ]),
      ),
    },
  });
}
function report(row: ProtectedBranchCi) {
  return describeIndicator({ snapshot: branchSnapshot([row]), inFlight: false, lastError: null });
}
function incidentSnapshot() {
  const ci = fixture();
  ci.outcomes!["workflow:2"].name = "CI";
  const nightly = protectedBranch({
    context: { workflowId: 3, event: "schedule", ref: "main", pr: null },
    failures: {
      "workflow:3": {
        ...ci.outcomes!["workflow:2"],
        scope: "workflow:3",
        name: "Nightly macOS Validation",
        state: "failed",
        runId: 20,
        url: url.replace("/10", "/20"),
      },
    },
    outcomes: {},
  });
  const snapshot = branchSnapshot([ci]);
  const raw = snapshot.raw as import("../shared/monitoring").BranchHealthSnapshot;
  raw.repositories[0].contexts[JSON.stringify([3, "schedule", "main", null])] = nightly;
  raw.summary.branches = 2;
  raw.summary.attention = 1;
  return snapshot;
}
afterEach(() => vi.unstubAllGlobals());
describe("meaningful current report links", () => {
  it("shows same-revision independent nightly failure first without stamping the passed CI", async () => {
    const snapshot = incidentSnapshot();
    const before = structuredClone(snapshot);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const view = describeIndicator({ snapshot, inFlight: false, lastError: null });
    expect(view.rows[0]).toMatchObject({
      result: "Failed",
      checkedAt: "2026-11-05T20:00:00Z",
      runLinks: [
        {
          label: "Nightly macOS Validation — Failed",
          url: url.replace("/10", "/20"),
          verdict: "failed",
        },
        { label: "CI — Passed", url, verdict: "passed" },
      ],
    });
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    expect(
      screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Nightly macOS Validation — Failed", url.replace("/10", "/20")],
      ["CI — Passed", url],
    ]);
    expect(screen.getByRole("link", { name: "Nightly macOS Validation — Failed" })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(screen.getByRole("link", { name: "CI — Passed" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(writeText).toHaveBeenCalledWith(
      `Protected CI failed\nexample/source · main · Failed · Last checked: 2026-11-05T20:00:00Z · Nightly macOS Validation — Failed: ${url.replace("/10", "/20")} · CI — Passed: ${url}`,
    );
    expect(snapshot).toEqual(before);
  });
  it("keeps retained failure and newer pending evidence distinct with stable semantic ordering", () => {
    const snapshot = incidentSnapshot();
    const raw = snapshot.raw as import("../shared/monitoring").BranchHealthSnapshot;
    const nightly = raw.repositories[0].contexts[JSON.stringify([3, "schedule", "main", null])];
    nightly.state = "pending";
    nightly.outcomes = {
      "workflow:3": {
        ...nightly.failures["workflow:3"],
        state: "pending",
        runId: 30,
        attempt: 2,
        url: url.replace("/10", "/30"),
      },
    };
    raw.summary.pending = 1;
    const input = { snapshot, inFlight: false, lastError: null };
    const view = describeIndicator(input);
    expect(view.rows[0].runLinks.map((link) => link.label)).toEqual([
      "Nightly macOS Validation · Attempt 1 — Failed",
      "CI — Passed",
      "Nightly macOS Validation · Attempt 2 — Pending",
    ]);
    const ci = raw.repositories[0].branches.main;
    ci.outcomes = Object.fromEntries(Object.entries(ci.outcomes!).reverse());
    nightly.failures = Object.fromEntries(Object.entries(nightly.failures).reverse());
    nightly.outcomes = Object.fromEntries(Object.entries(nightly.outcomes!).reverse());
    expect(describeIndicator(input).tooltip).toBe(view.tooltip);
  });
  it("collapses only positively bound passed required children into the named parent", () => {
    expect(report(fixture()).rows[0].runLinks).toEqual([
      { label: "Custom Pipeline Factory CI — Passed", url, verdict: "passed" },
    ]);
    expect(report(fixture()).tooltip).toContain(`Custom Pipeline Factory CI — Passed: ${url}`);
  });
  it.each(["failed", "pending", "unavailable"] as const)(
    "keeps %s children beside a passed parent",
    (state) => {
      const row = fixture();
      row.state = state;
      row.outcomes!["required:CPF 0:15368"].state = state;
      const links = report(row).rows[0].runLinks;
      expect(links).toHaveLength(2);
      expect(links).toContainEqual({
        label: `CPF 0 — ${state[0].toUpperCase() + state.slice(1)}`,
        url: `${url}/job/100`,
        verdict: state,
      });
      expect(links).toContainEqual({
        label: "Custom Pipeline Factory CI — Passed",
        url,
        verdict: "passed",
      });
      if (state === "failed") expect(links[0].verdict).toBe("failed");
    },
  );
  it("does not group other attempts, runs or unproven identities", () => {
    const row = fixture();
    row.outcomes!["required:CPF 0:15368"].attempt = 2;
    row.outcomes!["required:CPF 1:15368"].runId = undefined;
    row.outcomes!["required:CPF 2:15368"].url = `${url}/job/999`;
    // A required outcome already carries provider-bound membership; no job-name guessing.
    expect(report(row).rows[0].runLinks).toHaveLength(3);
  });
  it("rejects unsafe, wrong-repository and wrong-run destinations and uses honest missing-name fallback", () => {
    const row = fixture();
    row.outcomes!["workflow:2"].name = undefined;
    row.outcomes!["required:CPF 0:15368"].url = "javascript:alert(1)";
    row.outcomes!["required:CPF 1:15368"].url =
      "https://github.com/foreign/source/actions/runs/10/job/101";
    row.outcomes!["required:CPF 2:15368"].url =
      "https://github.com/example/source/actions/runs/99/job/102";
    expect(report(row).rows[0].runLinks).toEqual([
      { label: "Workflow run — Passed", url, verdict: "passed" },
    ]);
  });
  it("keeps duplicate workflow names distinct and deterministic across events and attempts", () => {
    const row = fixture();
    const parent = row.outcomes!["workflow:2"];
    row.outcomes!["workflow:3"] = {
      ...parent,
      scope: "workflow:3",
      runId: 20,
      attempt: 2,
      url: url.replace("/10", "/20"),
    };
    const expected = report(row);
    expect(expected.rows[0].runLinks).toHaveLength(2);
    expect(new Set(expected.rows[0].runLinks.map((link) => link.label)).size).toBe(2);
    row.outcomes = Object.fromEntries(Object.entries(row.outcomes!).reverse());
    expect(report(row).tooltip).toBe(expected.tooltip);
  });
  it("accepts absent/null legacy workflow paths without accepting malformed metadata", () => {
    const row = fixture();
    Object.assign(row.outcomes!["workflow:2"], { path: null });
    expect(report(row).rows[0].runLinks).toEqual([
      { label: "Custom Pipeline Factory CI — Passed", url, verdict: "passed" },
    ]);
    Object.assign(row.outcomes!["workflow:2"], { path: 17 });
    expect(report(row).rows).toEqual([]);
    expect(report(row).summary).toBe("Protected CI unavailable");
  });
  it("uses existing workflow file context only to distinguish otherwise identical names", () => {
    const row = fixture();
    row.outcomes!["workflow:2"].path = ".github/workflows/factory.yml";
    row.outcomes!["workflow:3"] = {
      ...row.outcomes!["workflow:2"],
      scope: "workflow:3",
      runId: 20,
      path: ".github/workflows/security.yml",
      url: url.replace("/10", "/20"),
    };
    expect(report(row).rows[0].runLinks.map((link) => link.label)).toEqual([
      "Custom Pipeline Factory CI · factory.yml — Passed",
      "Custom Pipeline Factory CI · security.yml — Passed",
    ]);
  });
  it("keeps every verdict accessible and copied beyond three links regardless of observation order", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const snapshot = branchSnapshot([fixture()]);
    const raw = snapshot.raw as import("../shared/monitoring").BranchHealthSnapshot;
    for (let i = 1; i <= 4; i++) {
      const context = { workflowId: i + 2, event: "schedule", ref: "main", pr: null };
      const current = fixture();
      current.context = context;
      current.state = (["failed", "pending", "unavailable", "passed"] as const)[i - 1];
      current.outcomes = {
        [`workflow:${i + 2}`]: {
          ...current.outcomes!["workflow:2"],
          scope: `workflow:${i + 2}`,
          runId: 20 + i,
          name: `Scheduled ${i}`,
          state: current.state,
          url: `https://github.com/example/source/actions/runs/${20 + i}`,
        },
      };
      raw.repositories[0].contexts[JSON.stringify([i + 2, "schedule", "main", null])] = current;
    }
    Object.assign(raw.summary, { branches: 5, attention: 1, pending: 1, unavailable: 1 });
    const input = { snapshot, inFlight: false, lastError: null };
    const view = describeIndicator(input);
    expect(view.rows[0].runLinks.map((link) => link.label)).toEqual([
      "Scheduled 1 — Failed",
      "Custom Pipeline Factory CI — Passed",
      "Scheduled 2 — Pending",
      "Scheduled 3 — Unavailable",
      "Scheduled 4 — Passed",
    ]);
    const before = structuredClone(snapshot);
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      view.rows[0].runLinks.map((link) => link.label),
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(writeText).toHaveBeenCalledWith(view.tooltip);
    for (const link of view.rows[0].runLinks) {
      expect(screen.getByRole("link", { name: link.label })).toHaveAttribute("href", link.url);
      expect(writeText.mock.calls[0][0]).toContain(`${link.label}: ${link.url}`);
    }
    expect(snapshot).toEqual(before);
    raw.repositories[0].contexts = Object.fromEntries(
      Object.entries(raw.repositories[0].contexts).reverse(),
    );
    expect(describeIndicator(input)).toEqual(view);
  });
  it("renders and copies the exact same complete selected labels and URLs beyond three rows", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const rows = Array.from({ length: 5 }, (_, i) => ({ ...fixture(), branch: `release/${i}` }));
    const snapshot = branchSnapshot([...rows, protectedBranch({ repository: "other/failure" })]);
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    expect(
      screen.getAllByRole("link", { name: "Custom Pipeline Factory CI — Passed" }),
    ).toHaveLength(5);
    expect(screen.getAllByRole("link")).toHaveLength(5);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(writeText).toHaveBeenCalledWith(
      describeIndicator({ snapshot, inFlight: false, lastError: null }).tooltip,
    );
    for (const link of screen.getAllByRole("link")) {
      expect(writeText.mock.calls[0][0]).toContain(
        `${link.textContent}: ${link.getAttribute("href")}`,
      );
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });
});
