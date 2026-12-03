import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";
import { seedSchedulerSmoke } from "../lib/schedulerObservations";
import { probeVelocityChart } from "./devBridgeVelocity";
import { getAboutInfo } from "../services/about";
import { selectWorkspaceRoot } from "../services/workspace";
import { getWorkspaceGitBackground, setWorkspaceAutoSync } from "../services/git";
import { setGitBackgroundProjectionConnected } from "../features/git/commands";
import { refreshWorkspaceSummary } from "../features/workspace";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import type { AppDispatch, RootState } from "../store/store";

interface SmokeContext {
  store: { getState(): RootState };
  dispatch: AppDispatch;
}

async function captureProtectedReport(expectedInstance: string): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV) return fail("Protected report smoke is development-only");
  const about = await getAboutInfo();
  if (
    !expectedInstance ||
    about.devInstanceId !== expectedInstance ||
    about.buildMode !== "development"
  )
    return fail("Protected report smoke instance mismatch");
  const report = document.querySelector<HTMLElement>(".remote-ci-details");
  const button = report
    ?.closest('[role="dialog"]')
    ?.querySelector<HTMLButtonElement>(".status-details-footer .status-details-copy-btn");
  if (!report || !button) return fail("Open the current Remote CI report before copying");
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let clipboard: string | null = null;
  try {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          clipboard = text;
        },
      },
    });
    button.click();
    await Promise.resolve();
    return {
      ok: clipboard !== null,
      interaction: "synthetic Copy owner with intercepted writeText; not native clipboard",
      clipboard,
      text: report.textContent,
      attributes: Array.from(report.querySelectorAll("*")).flatMap((node) =>
        Array.from(node.attributes).map((attribute) => [attribute.name, attribute.value]),
      ),
      collapsedLists: report.querySelectorAll("details").length,
      aria: document.querySelector(".workspace-ci-indicator--remote")?.getAttribute("aria-label"),
      rows: Array.from(report.querySelectorAll<HTMLElement>(".remote-ci-branch")).map((row) => ({
        repository: row.querySelector("strong")?.textContent,
        branchResult: row.children[1]?.textContent,
        checkedAt: row.querySelector("time")?.getAttribute("datetime") ?? null,
        links: Array.from(row.querySelectorAll("a")).map((link) => link.href),
        width: row.getBoundingClientRect().width,
        scrollWidth: row.scrollWidth,
      })),
    };
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
}

async function handleGitBackgroundSmoke(
  command: Extract<DevBridgeCommand, { type: "git-background-smoke" }>,
  store: SmokeContext["store"],
  dispatch: AppDispatch,
): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV) return fail("Git background smoke is development-only");
  if (command.action === "disconnect" || command.action === "reconnect") {
    await setGitBackgroundProjectionConnected(command.action === "reconnect");
  } else if (command.action === "preference") {
    if (!command.workspaceRoot || typeof command.enabled !== "boolean")
      return fail("Preference smoke requires root and enabled");
    await setWorkspaceAutoSync(command.workspaceRoot, command.enabled);
    await dispatch(applyWorkspaceAutoSync()).unwrap();
  } else if (command.action === "select") {
    if (!command.workspaceRoot) return fail("Selection smoke requires root");
    await selectWorkspaceRoot(command.workspaceRoot);
    await dispatch(refreshWorkspaceSummary()).unwrap();
  } else if (command.action !== "snapshot") return fail("Unknown Git smoke action");
  return {
    ok: true,
    native: await getWorkspaceGitBackground(),
    projected: store.getState().git.nativeBackground,
  };
}

export async function handleDevBridgeSmoke(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "scheduler-smoke"
        | "git-background-smoke"
        | "protected-report-smoke"
        | "kanban-velocity-smoke";
    }
  >,
  context: SmokeContext,
): Promise<DevBridgeResult> {
  const { store, dispatch } = context;
  switch (command.type) {
    case "scheduler-smoke":
      return seedSchedulerSmoke(
        store.getState().workspace.summary?.root ?? null,
        command.storageScenario,
      )
        ? { ok: true, fixture: "Fact-only presentation fixtures; no jobs executed" }
        : fail("Scheduler smoke is development-only and requires a known storage scenario");
    case "git-background-smoke":
      return handleGitBackgroundSmoke(command, store, dispatch);
    case "protected-report-smoke":
      return captureProtectedReport(command.expectedInstance);
    case "kanban-velocity-smoke":
      return probeVelocityChart(command);
  }
}

export async function handleOtherDevBridgeCommand(
  command: DevBridgeCommand,
  dispatch: AppDispatch,
): Promise<DevBridgeResult> {
  if (import.meta.env.DEV && String((command as { type: unknown }).type).startsWith("demo-"))
    return (await import("./devBridgeDemo")).handleDemoCommand(command, dispatch);
  return fail("unknown command", { command });
}
