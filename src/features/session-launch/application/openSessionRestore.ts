import {
  REMEMBERED_SESSIONS_VERSION,
  isColdStart,
  planSessionRestore,
  type RememberedSessionsRead,
  type RememberedSessionsRecord,
  type SessionRestoreTabFact,
} from "../domain/sessionRestore";
import type { RememberedSessionsTracker } from "./rememberedSessionsTracker";
import {
  runSessionRestore,
  type SessionRestoreCapabilities,
  type SessionRestoreOutcome,
} from "./sessionRestore";

const SETTLE_AFTER_RECOVERY_MS = 20_000;

export interface OpenSessionRestoreLifetime {
  initialization: { root: string } | null;
  coldRestoreSpent: boolean;
  tracker: RememberedSessionsTracker | null;
}

interface OpenSessionRestoreSelection {
  workspaceRoot: string | null;
  enabled: boolean;
}

interface OpenSessionRestorePorts {
  selection(): OpenSessionRestoreSelection | null;
  readNativeId(): Promise<string>;
  load(root: string): RememberedSessionsRead;
  save(record: RememberedSessionsRecord): void;
  clear(root: string): void;
  createTracker(record: RememberedSessionsRecord): RememberedSessionsTracker;
  facts(): readonly SessionRestoreTabFact[];
  schedule(run: () => void, delayMs: number): void;
  resolveHistory(path: string): Promise<string | null>;
  isOpen(path: string): boolean;
  openHistory(
    history: { id: string; path: string; label: string; timestamp: string },
    sendContinue: boolean,
  ): string | null;
  openTask: SessionRestoreCapabilities["openTask"];
  trace(outcome: SessionRestoreOutcome): void;
  settled(root: string): void;
  warn(message: string): void;
}

function restoreWarning(outcomes: readonly SessionRestoreOutcome[]): string | null {
  const skipped = outcomes.filter(
    (outcome): outcome is Extract<SessionRestoreOutcome, { status: "skipped" }> =>
      outcome.status === "skipped" && outcome.reason !== "already open",
  );
  if (!skipped.length) return null;
  const restored = outcomes.filter((outcome) => outcome.status === "restored").length;
  const named = skipped
    .slice(0, 3)
    .map((outcome) => `${outcome.entry.label} (${outcome.reason})`)
    .join("; ");
  const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : "";
  return `Restored ${restored} AI session${restored === 1 ? "" : "s"}. Skipped ${skipped.length}: ${named}${more}.`;
}

export async function restoreOpenSessionsOnLaunch(
  { workspaceRoot: root, enabled }: OpenSessionRestoreSelection,
  lifetime: OpenSessionRestoreLifetime,
  ports: OpenSessionRestorePorts,
): Promise<void> {
  if (!root) return;
  if (!enabled) {
    lifetime.tracker?.dispose();
    lifetime.tracker = null;
    lifetime.initialization = null;
    ports.clear(root);
    ports.settled(root);
    return;
  }
  if (lifetime.initialization?.root === root) return;
  try {
    await restoreSelectedWorkspace(root, lifetime, ports);
  } finally {
    if (ports.selection()?.workspaceRoot === root) ports.settled(root);
  }
}

async function restoreSelectedWorkspace(
  root: string,
  lifetime: OpenSessionRestoreLifetime,
  ports: OpenSessionRestorePorts,
): Promise<void> {
  const initialization = { root };
  lifetime.initialization = initialization;
  const isSelected = () => {
    const selection = ports.selection();
    return (
      lifetime.initialization === initialization &&
      selection?.enabled === true &&
      selection.workspaceRoot === root
    );
  };

  let backendId: string;
  try {
    backendId = await ports.readNativeId();
  } catch {
    if (lifetime.initialization === initialization) lifetime.initialization = null;
    return;
  }
  if (!isSelected()) return;

  const read = ports.load(root);
  if (read.state === "unsupported") {
    ports.warn(`Open AI sessions were not restored: ${read.reason}.`);
  }
  const entries = read.state === "ready" ? read.record.entries : [];
  const cold =
    !lifetime.coldRestoreSpent && read.state === "ready" && isColdStart(read.record, backendId);
  lifetime.coldRestoreSpent = true;
  const claim: RememberedSessionsRecord = {
    version: REMEMBERED_SESSIONS_VERSION,
    workspaceRoot: root,
    backendId,
    entries,
  };
  ports.save(claim);
  lifetime.tracker?.dispose();
  const tracker = ports.createTracker(claim);
  lifetime.tracker = tracker;
  tracker.update(ports.facts());
  const isCurrent = () => lifetime.tracker === tracker && isSelected();

  if (!cold) {
    if (entries.length > 0) {
      ports.schedule(() => {
        if (!isCurrent()) return;
        const open = new Set(ports.facts().map((fact) => fact.path));
        tracker.markObserved(entries.map((entry) => entry.path).filter((path) => !open.has(path)));
        tracker.flush();
      }, SETTLE_AFTER_RECOVERY_MS);
    }
    return;
  }

  const openPaths = new Set(
    entries.map((entry) => entry.path).filter((path) => ports.isOpen(path)),
  );
  const steps = planSessionRestore({ enabled: true, entries, openPaths });
  const outcomes = await runSessionRestore(steps, {
    isCurrent,
    fileAvailable: async (path) => (await ports.resolveHistory(path)) === path,
    isOpen: ports.isOpen,
    openSession: async (entry, sendContinue) => {
      const id =
        entry.path
          .split("/")
          .pop()
          ?.replace(/\.jsonl$/, "") ?? entry.path;
      return ports.openHistory(
        { id, path: entry.path, label: entry.label, timestamp: "" },
        sendContinue,
      )
        ? null
        : "no workspace is open";
    },
    openTask: ports.openTask,
  });
  for (const outcome of outcomes) ports.trace(outcome);
  if (!isCurrent()) return;
  tracker.markObserved(
    outcomes.filter((outcome) => outcome.status === "skipped").map((o) => o.entry.path),
  );
  tracker.flush();
  const warning = restoreWarning(outcomes);
  if (warning) ports.warn(warning);
}
