import { describe, expect, it } from "vitest";
import { classifyNetworkFailure } from "../lib/networkAvailability";
import {
  networkAvailabilityCleared,
  networkAvailabilitySlice,
  networkRecoveryCheckFinished,
  networkRecoveryCheckStarted,
  networkUnavailableDetected,
} from "../store/slices/networkAvailabilitySlice";
import { selectNetworkAvailabilityIndicator } from "../store/selectors/networkAvailabilitySelectors";
import { createTestStore } from "./factories";

describe("network availability", () => {
  it("classifies covered GitHub/git network failures conservatively", () => {
    expect(
      classifyNetworkFailure(
        "ssh: connect to host github.com port 22: Undefined error: 0\nfatal: Could not read from remote repository.",
      ),
    ).toMatchObject({ kind: "ssh", dependency: "git" });
    expect(
      classifyNetworkFailure("fatal: unable to access: Could not resolve host: github.com"),
    ).toMatchObject({ kind: "dns" });
    expect(
      classifyNetworkFailure(
        "Post https://api.github.com/graphql: dial tcp: lookup api.github.com: no such host",
      ),
    ).toMatchObject({ dependency: "github-cli" });
    expect(classifyNetworkFailure("connect: network is unreachable")).toMatchObject({
      kind: "unreachable",
    });
    expect(classifyNetworkFailure("connection refused")).toMatchObject({ kind: "refused" });
  });

  it("does not classify auth, permission, dirty, conflict, or missing-tool errors as network", () => {
    expect(classifyNetworkFailure("Permission denied (publickey).")).toBeNull();
    expect(
      classifyNetworkFailure("You are not logged into any GitHub hosts. Run gh auth login."),
    ).toBeNull();
    expect(classifyNetworkFailure("GitHub CLI (`gh`) is not installed")).toBeNull();
    expect(
      classifyNetworkFailure("native pull stopped because local dirty files could be overwritten"),
    ).toBeNull();
    expect(classifyNetworkFailure("merge conflict in README.md")).toBeNull();
  });

  it("stores outage facts and derives a visible toolbar view model", () => {
    const store = createTestStore();
    store.dispatch(
      networkUnavailableDetected({
        classification: {
          kind: "timeout",
          dependency: "github",
          summary: "connection timed out",
        },
        sourceAction: "scheduled-refresh",
        failedAt: Date.UTC(2026, 5, 29, 9, 10),
      }),
    );

    const view = selectNetworkAvailabilityIndicator(store.getState());
    expect(view.visible).toBe(true);
    if (view.visible) {
      expect(view.label).toBe("Net offline");
      expect(view.tooltip).toContain("scheduled-refresh");
      expect(view.tooltip).toContain("connection timed out");
    }

    store.dispatch(networkRecoveryCheckStarted());
    const checking = selectNetworkAvailabilityIndicator(store.getState());
    expect(checking.visible && checking.label).toBe("Net checking");

    store.dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
    expect(selectNetworkAvailabilityIndicator(store.getState()).visible).toBe(false);
  });

  it("records recovery check failures without clearing the outage", () => {
    let state = networkAvailabilitySlice.reducer(
      undefined,
      networkUnavailableDetected({
        classification: { kind: "dns", dependency: "github", summary: "no such host" },
        sourceAction: "CI monitor",
        failedAt: 1,
      }),
    );
    state = networkAvailabilitySlice.reducer(state, networkRecoveryCheckStarted());
    state = networkAvailabilitySlice.reducer(
      state,
      networkRecoveryCheckFinished({ checkedAt: 2, error: "still offline" }),
    );

    expect(state.outage?.sourceAction).toBe("CI monitor");
    expect(state.recovery).toMatchObject({
      inFlight: false,
      lastCheckedAt: 2,
      lastError: "still offline",
    });
  });
});
