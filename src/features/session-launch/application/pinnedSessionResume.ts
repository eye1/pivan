import type { PinnedSession } from "../domain/pinnedSessions";
import type { PiSessionLaunchIdentity } from "../domain/shellModel";

interface PinnedResumeRequest {
  label: string;
  launchIdentity: PiSessionLaunchIdentity;
  resumeSession: { id: string; path: string; label: string; timestamp: string };
  canLand(): boolean;
}

interface PinnedResumePorts {
  workspaceRoot(): string | undefined;
  isMounted(): boolean;
  findOpen(path: string): string | undefined;
  resolvePath(path: string): Promise<string | null>;
  captureFocus(): () => boolean;
  hasEpic(epicId: string): boolean;
  select(sessionId: string): void;
  start(request: PinnedResumeRequest): string | null;
  pending(value: boolean): void;
  missing(): void;
  error(message: string | null): void;
}

export async function activatePinnedSession(
  pin: PinnedSession,
  workspaceRoot: string,
  attempt: { inFlight: boolean },
  ports: PinnedResumePorts,
) {
  if (ports.workspaceRoot() !== workspaceRoot || attempt.inFlight) return;
  const { path, label } = pin;
  const existing = ports.findOpen(path);
  if (existing) {
    ports.select(existing);
    return;
  }
  attempt.inFlight = true;
  ports.pending(true);
  ports.error(null);
  const canLand = ports.captureFocus();
  const isCurrent = () => ports.isMounted() && ports.workspaceRoot() === workspaceRoot;
  try {
    const resolved = await ports.resolvePath(path);
    if (!isCurrent()) return;
    const nowOpen = ports.findOpen(path);
    if (nowOpen) {
      if (canLand()) ports.select(nowOpen);
      return;
    }
    if (resolved !== path) {
      ports.missing();
      return;
    }
    const epicId = pin.epicId && ports.hasEpic(pin.epicId) ? pin.epicId : undefined;
    const started = ports.start({
      label,
      launchIdentity: { role: pin.kind === "epic" ? "epic" : "other", epicId },
      resumeSession: {
        id:
          path
            .split("/")
            .pop()
            ?.replace(/\.jsonl$/, "") ?? path,
        path,
        label,
        timestamp: "",
      },
      canLand,
    });
    if (!started) ports.error("Could not resume this session.");
  } catch (failure) {
    if (isCurrent()) ports.error(failure instanceof Error ? failure.message : String(failure));
  } finally {
    attempt.inFlight = false;
    if (isCurrent()) ports.pending(false);
  }
}
