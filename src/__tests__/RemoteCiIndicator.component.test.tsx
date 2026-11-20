import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openIndicatorDetails } from "./test-utils";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import type { BranchHealthSnapshot } from "../shared/monitoring";

afterEach(() => vi.unstubAllGlobals());
const forbidden =
  /Historical|unmonitored|retained|diagnostic|enrollment|eligibility|discovery|attempt|Overall poll|PRIVATE|FEATURE_SENTINEL|More repositories|Branch history|revision/i;

describe("RemoteCiIndicator complete current report", () => {
  it("shows only current fields and safe links on keyboard focus; Escape/Close restore focus", () => {
    render(<RemoteCiIndicator snapshot={branchSnapshot()} inFlight={false} lastError={null} />);
    const indicator = screen.getByRole("status");
    expect(indicator).not.toHaveAttribute("title");
    openIndicatorDetails(indicator);
    expect(indicator).toHaveFocus();
    const details = screen.getByRole("dialog");
    expect(details).toHaveTextContent("example/source");
    expect(details).toHaveTextContent("main · Failed");
    expect(screen.getByLabelText("Last checked: 2026-11-05T20:00:00Z")).toHaveAttribute(
      "dateTime",
      "2026-11-05T20:00:00Z",
    );
    expect(screen.getByRole("link", { name: "Optional tests — Failed" })).toHaveAttribute(
      "href",
      "https://github.com/example/source/actions/runs/10",
    );
    expect(details).not.toHaveTextContent(forbidden);
    fireEvent.keyDown(indicator, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(indicator).toHaveFocus();
  });
  it("keeps failure and current pending links without history narration or automatic actions", () => {
    const previous = protectedBranch().failures["workflow:1"];
    const current = {
      ...previous,
      revision: "b".repeat(40),
      state: "pending" as const,
      runId: 20,
      url: "https://github.com/example/source/actions/runs/20",
    };
    render(
      <RemoteCiIndicator
        snapshot={branchSnapshot([
          protectedBranch({
            state: "pending",
            recoveryPending: true,
            revision: current.revision,
            outcomes: { "workflow:1": current },
          }),
        ])}
        inFlight={false}
        lastError={null}
      />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Failed · Pending");
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      previous.url,
      current.url,
    ]);
    expect(screen.getByRole("dialog")).not.toHaveTextContent(forbidden);
    expect(screen.queryByRole("button", { name: /repair|start|merge/i })).toBeNull();
  });
  it("disposes open details on recovery and reopens closed on renewed failure", () => {
    const { rerender } = render(
      <RemoteCiIndicator snapshot={branchSnapshot([])} inFlight={false} lastError={null} />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<RemoteCiIndicator snapshot={branchSnapshot()} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("main · Failed");
    screen.getByRole("button", { name: "Close" }).focus();
    rerender(
      <RemoteCiIndicator
        snapshot={branchSnapshot([protectedBranch({ state: "passed", failures: {} })])}
        inFlight={false}
        lastError={null}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<RemoteCiIndicator snapshot={branchSnapshot()} inFlight={false} lastError={null} />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("excludes 196 feature contexts, seven retained failures, recovered history and diagnostics from every surface without mutations", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const snapshot = branchSnapshot([
      protectedBranch({
        state: "passed",
        failures: {},
        history: [
          {
            ...protectedBranch().failures["workflow:1"],
            disposition: "recovered",
            name: "PRIVATE_HISTORY",
          },
        ],
      }),
      protectedBranch({ repository: "other/failure" }),
    ]);
    const raw = snapshot.raw as BranchHealthSnapshot;
    raw.diagnostics = [{ path: "PRIVATE_TASK", reason: "PRIVATE_EXCEPTION" }];
    for (let index = 0; index < 196; index++) {
      const context = {
        workflowId: index + 1,
        event: "push",
        ref: `FEATURE_SENTINEL/${index}`,
        pr: null,
      };
      raw.repositories[0].contexts[
        JSON.stringify([context.workflowId, context.event, context.ref, null])
      ] = protectedBranch({
        branch: context.ref,
        context,
        state: "unavailable",
        failures: index < 7 ? protectedBranch().failures : {},
      });
    }
    const before = JSON.stringify(snapshot);
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("☁ CI ! 1");
    openIndicatorDetails(screen.getByRole("status"));
    const details = screen.getByRole("dialog");
    expect(details.querySelectorAll(".remote-ci-branch")).toHaveLength(2);
    expect(details.querySelectorAll("details")).toHaveLength(0);
    expect(document.body.innerHTML).not.toMatch(forbidden);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(writeText.mock.calls[0][0]).not.toMatch(forbidden);
    expect(writeText.mock.calls[0][0]).toContain("example/source · main · Passed");
    expect(JSON.stringify(snapshot)).toBe(before);
  });
  it("renders all twelve failure rows without collapsed identities; Close remains reachable", () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      protectedBranch({ branch: `release/${String(index).padStart(2, "0")}` }),
    );
    render(<RemoteCiIndicator snapshot={branchSnapshot(rows)} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    const details = screen.getByRole("dialog");
    expect(details.querySelectorAll(".remote-ci-branch")).toHaveLength(12);
    expect(details.querySelectorAll("details")).toHaveLength(0);
    expect(screen.getAllByRole("link")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveFocus();
  });
  it("omits exact no-CI and provenance while keeping genuine failure and unavailable beside healthy rows", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const snapshot = branchSnapshot([
      protectedBranch({
        repository: "hidden/no-ci",
        state: "not-configured",
        failures: {},
        outcomes: {},
        configuration: {
          repository: "hidden/no-ci",
          base: "main",
          hostedCi: false,
          checks: [],
          origin: "provider-discovered",
        },
      }),
      protectedBranch({ state: "passed", failures: {} }),
      protectedBranch({ branch: "release/failure" }),
      protectedBranch({
        branch: "release/unavailable",
        state: "unavailable",
        failures: {},
        error: "PRIVATE_EXCEPTION",
      }),
    ]);
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("main · Passed");
    expect(screen.getByRole("dialog")).toHaveTextContent("release/failure · Failed");
    expect(screen.getByRole("dialog")).toHaveTextContent("release/unavailable · Unavailable");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(document.body.innerHTML).not.toMatch(/hidden\/no-ci|provider-discovered|PRIVATE|N\/A/);
    expect(writeText.mock.calls[0][0]).not.toMatch(
      /hidden\/no-ci|provider-discovered|PRIVATE|N\/A/,
    );
  });
  it("never displays zero-reference unknown repositories; known qualifying references stay unavailable", () => {
    const snapshot = branchSnapshot([
      protectedBranch({ state: "passed", failures: {} }),
      protectedBranch({ repository: "other/source", state: "passed", failures: {} }),
    ]);
    const raw = snapshot.raw as BranchHealthSnapshot;
    raw.repositories[1].eligibility.state = "unknown";
    raw.selectionIncomplete = true;
    raw.summary = { ...raw.summary, activeRepositories: 1, branches: 1, unavailable: 2 };
    const { rerender } = render(
      <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError="transport error" />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("other/source");
    expect(screen.getByRole("status")).toHaveAttribute(
      "aria-label",
      "Remote CI. Protected CI unavailable",
    );
    raw.repositories[1].eligibility.references = [
      { taskPath: "PRIVATE_TASK", status: "🟡 In progress", closedAt: null, base: "main" },
    ];
    rerender(
      <RemoteCiIndicator snapshot={{ ...snapshot }} inFlight={false} lastError="transport error" />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("other/source");
    expect(screen.getByRole("dialog")).toHaveTextContent("main · Unavailable");
    expect(document.body.innerHTML).not.toMatch(forbidden);
  });
  it("never fabricates a protected branch, time or link before discovery", () => {
    const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
    const raw = snapshot.raw as BranchHealthSnapshot;
    raw.repositories[0].branches = {};
    raw.repositories[0].error = "PRIVATE_DISCOVERY_ERROR";
    raw.summary = { ...raw.summary, branches: 0, unavailable: 1 };
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("— · Unavailable");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("dialog").querySelector("time")).toBeNull();
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/main|PRIVATE/);
  });
});
