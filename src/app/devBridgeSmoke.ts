import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";
import { seedSchedulerSmoke } from "../lib/schedulerObservations";
import { probeVelocityChart } from "./devBridgeVelocity";
import { getAboutInfo } from "../services/about";
import { NEEDS_YOU_CLICK } from "../services/needsYouNotifications";
import { emit } from "../services/nativeTransport";
import { selectWorkspaceRoot } from "../services/workspace";
import { getWorkspaceGitBackground } from "../services/git";
import { setGitBackgroundProjectionConnected } from "../features/git/commands";
import { refreshWorkspaceSummary } from "../features/workspace";
import type { AppDispatch, RootState } from "../store/store";

interface SmokeContext {
  store: { getState(): RootState };
  dispatch: AppDispatch;
}

let clipboardCaptureActive = false;

async function withInterceptedClipboard(
  capture: (writes: string[]) => DevBridgeResult | Promise<DevBridgeResult>,
): Promise<DevBridgeResult> {
  if (clipboardCaptureActive) return fail("Another smoke clipboard capture is active");
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writes: string[] = [];
  clipboardCaptureActive = true;
  try {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          writes.push(text);
        },
      },
    });
    try {
      return await capture(writes);
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  } finally {
    clipboardCaptureActive = false;
  }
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
  return withInterceptedClipboard(async (writes) => {
    button.click();
    await Promise.resolve();
    const clipboard = writes[writes.length - 1] ?? null;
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
  });
}

async function captureReplyCopy(
  command: Extract<DevBridgeCommand, { type: "reply-copy-smoke" }>,
  store: SmokeContext["store"],
): Promise<DevBridgeResult> {
  if (
    !import.meta.env.DEV ||
    !import.meta.env.VITE_PIVAN_DISPOSABLE_DEV_START ||
    import.meta.env.VITE_PIVAN_DEMO === "1"
  )
    return fail("Reply copy smoke requires a fresh disposable dev launcher run");

  const { surface, target, index = 0, expectedText } = command;
  if (
    (surface !== "session" && surface !== "debug") ||
    (target !== "message" && target !== "code") ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > 31 ||
    typeof expectedText !== "string" ||
    expectedText.length > 65_536
  )
    return fail("Reply copy smoke requires a known surface, target, index and fixture text");

  const about = await getAboutInfo();
  const root = store.getState().workspace.summary?.root;
  if (
    !root?.endsWith("/reply-copy-fixture") ||
    root !== command.expectedWorkspace ||
    root !== about.workspaceRoot ||
    !command.expectedInstance ||
    command.expectedInstance !== about.devInstanceId ||
    about.buildMode !== "development"
  )
    return fail("Reply copy smoke instance or fixture mismatch");

  const panel = surface === "session" ? ".tab-session" : ".tab-ai";
  const label = target === "message" ? "Copy message" : "Copy code";
  const buttons = document.querySelectorAll<HTMLButtonElement>(
    `.task-cockpit-pane ${panel} button.pi-reply-copy-button[aria-label="${label}"]`,
  );
  const button = Array.from(buttons).filter((candidate) => candidate.getClientRects().length > 0)[
    index
  ];
  if (!button || button.disabled || button.getAttribute("aria-disabled") === "true")
    return fail("Reply copy smoke requires a visible, enabled fixture Copy button");

  return withInterceptedClipboard((writes) => {
    button.click();
    return writes.length === 1 && writes[0] === expectedText
      ? { ok: true, synthetic: true, writeCount: 1 }
      : fail("Synthetic reply Copy did not write the exact fixture text once", {
          writeCount: writes.length,
        });
  });
}

async function handleGitBackgroundSmoke(
  command: Extract<DevBridgeCommand, { type: "git-background-smoke" }>,
  store: SmokeContext["store"],
  dispatch: AppDispatch,
): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV) return fail("Git background smoke is development-only");
  if (command.action === "disconnect" || command.action === "reconnect") {
    await setGitBackgroundProjectionConnected(command.action === "reconnect");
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

async function sendWorkspaceDropSmoke(
  command: Extract<DevBridgeCommand, { type: "workspace-drop-smoke" }>,
  store: SmokeContext["store"],
): Promise<DevBridgeResult> {
  if (
    !import.meta.env.DEV ||
    !import.meta.env.VITE_PIVAN_DISPOSABLE_DEV_START ||
    import.meta.env.VITE_PIVAN_DEMO === "1"
  )
    return fail("Workspace drop smoke requires a fresh disposable dev launcher run");
  const about = await getAboutInfo();
  const root = store.getState().workspace.summary?.root;
  if (
    !root ||
    root !== command.expectedWorkspace ||
    root !== about.workspaceRoot ||
    !command.expectedInstance ||
    command.expectedInstance !== about.devInstanceId ||
    about.buildMode !== "development"
  )
    return fail("Workspace drop smoke instance or fixture mismatch");

  const webview = getCurrentWebview();
  const target = { kind: "Webview", label: webview.label } as const;
  if (command.action === "leave") {
    await webview.emitTo(target, "tauri://drag-leave");
    return { ok: true, synthetic: true };
  }
  if (command.action !== "enter" && command.action !== "over" && command.action !== "drop")
    return fail("Unknown workspace drop smoke action");
  const row = Array.from(
    document.querySelectorAll<HTMLElement>("[data-workspace-drop-surface] [data-workspace-path]"),
  ).find((element) => element.dataset.workspacePath === `${root}/${command.row}`);
  if (!row) return fail("Workspace drop smoke requires a rendered Workspace tree row");
  const rect = row.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  if (!row.contains(document.elementFromPoint(x, y)))
    return fail("Workspace drop smoke row center is not hittable");
  const sources = command.sources ?? [];
  if (
    !Array.isArray(sources) ||
    sources.length > 16 ||
    sources.some(
      (name) =>
        typeof name !== "string" || !/^(?:volume\/)?[a-zA-Z0-9][a-zA-Z0-9._ -]{0,80}$/.test(name),
    )
  )
    return fail("Workspace drop smoke accepts only named entries under artifacts/.drop-smoke");
  const scale = about.os === "macos" ? 1 : window.devicePixelRatio || 1;
  const position = { x: x * scale, y: y * scale };
  const paths = sources.map((name) => `${root}/artifacts/.drop-smoke/${name}`);
  await webview.emitTo(target, `tauri://drag-${command.action}`, { position, paths });
  return { ok: true, synthetic: true, position };
}

async function smokeEditShortcuts(
  command: Extract<DevBridgeCommand, { type: "edit-shortcuts-smoke" }>,
  store: SmokeContext["store"],
): Promise<DevBridgeResult> {
  if (
    !import.meta.env.DEV ||
    !import.meta.env.VITE_PIVAN_DISPOSABLE_DEV_START ||
    import.meta.env.VITE_PIVAN_DEMO === "1"
  )
    return fail("Edit shortcuts smoke requires a fresh disposable dev launcher run");
  const about = await getAboutInfo();
  const root = store.getState().workspace.summary?.root;
  if (
    !root ||
    root !== command.expectedWorkspace ||
    root !== about.workspaceRoot ||
    !command.expectedInstance ||
    command.expectedInstance !== about.devInstanceId ||
    about.buildMode !== "development"
  )
    return fail("Edit shortcuts smoke instance or fixture mismatch");

  const preview = document.querySelector<HTMLElement>(".markdown-preview");
  const selection = window.getSelection();
  const field = document.querySelector<HTMLInputElement>(
    "#files-workspace-pane:not([hidden]) .sidebar-search-input",
  );
  const selectsField = command.action === "select-field";
  if (selectsField) {
    if (!field?.value || !field.getClientRects().length)
      return fail("Open Workspace filename search with fixture text");
    field.focus();
    field.setSelectionRange(0, 0);
  } else {
    if (command.action !== "copy-preview" && command.action !== "select-preview")
      return fail("Unknown edit shortcuts smoke action");
    if (
      !preview ||
      !selection?.rangeCount ||
      selection.isCollapsed ||
      !preview.contains(selection.getRangeAt(0).commonAncestorContainer)
    )
      return fail("Select fixture text inside the Markdown preview first");
    if (command.action === "copy-preview") {
      const expected = selection.toString();
      return withInterceptedClipboard((writes) => {
        const event = new KeyboardEvent("keydown", {
          key: "c",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        });
        preview.dispatchEvent(event);
        const clipboard = writes[writes.length - 1] ?? null;
        return event.defaultPrevented && clipboard === expected
          ? { ok: true, clipboard, synthetic: true }
          : fail("Synthetic Cmd+C did not copy the expected preview selection");
      });
    }
    const range = selection.getRangeAt(0).cloneRange();
    if (range.cloneContents().textContent === preview.textContent)
      return fail("Select only part of the Markdown preview first");
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  await getCurrentWebview().emit("native-edit-menu-action", "selectAll");
  const deadline = performance.now() + 1_500;
  do {
    const selected = selectsField
      ? field?.selectionStart === 0 && field.selectionEnd === field.value.length
      : selection?.rangeCount &&
        selection.getRangeAt(0).cloneContents().textContent === preview?.textContent;
    if (selected) return { ok: true, synthetic: true, target: selectsField ? "field" : "preview" };
    await new Promise((resolve) => setTimeout(resolve, 25));
  } while (performance.now() < deadline);
  return fail("Synthetic Select All did not select the expected target", {
    target: selectsField ? "field" : "preview",
    rangeCount: selection?.rangeCount,
    activeTag: document.activeElement?.tagName,
  });
}

async function smokeNeedsYouClick(
  command: Extract<DevBridgeCommand, { type: "needs-you-click-smoke" }>,
  store: SmokeContext["store"],
): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV || !import.meta.env.VITE_PIVAN_DISPOSABLE_DEV_START)
    return fail("Needs-you click smoke requires a fresh disposable dev launcher run");
  const { expectedInstance, expectedWorkspace, sessionId, task } = command;
  const about = await getAboutInfo();
  const root = store.getState().workspace.summary?.root;
  if (
    !root ||
    root !== expectedWorkspace ||
    root !== about.workspaceRoot ||
    !expectedInstance ||
    expectedInstance !== about.devInstanceId ||
    about.buildMode !== "development" ||
    typeof sessionId !== "string" ||
    !sessionId ||
    sessionId.length > 256 ||
    (task !== null &&
      (typeof task !== "string" || !/^epics\/E\d{4}-[a-z0-9-]+\/T\d{4}-[a-z0-9-]+$/.test(task)))
  )
    return fail("Needs-you click smoke instance or target mismatch");
  await emit(NEEDS_YOU_CLICK, { workspace: root, sessionId, task });
  return { ok: true, interaction: "synthetic notification click; no native focus or posting" };
}

export async function handleDevBridgeSmoke(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "workspace-drop-smoke"
        | "scheduler-smoke"
        | "git-background-smoke"
        | "protected-report-smoke"
        | "edit-shortcuts-smoke"
        | "needs-you-click-smoke"
        | "reply-copy-smoke"
        | "kanban-velocity-smoke";
    }
  >,
  context: SmokeContext,
): Promise<DevBridgeResult> {
  const { store, dispatch } = context;
  switch (command.type) {
    case "workspace-drop-smoke":
      return sendWorkspaceDropSmoke(command, store);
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
    case "edit-shortcuts-smoke":
      return smokeEditShortcuts(command, store);
    case "needs-you-click-smoke":
      return smokeNeedsYouClick(command, store);
    case "reply-copy-smoke":
      return captureReplyCopy(command, store);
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
