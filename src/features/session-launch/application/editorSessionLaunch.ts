import type { PiResumeSessionSummary } from "../../../types/piRpc";
import {
  buildEpicAssistantPiSessionLabel,
  buildEpicAssistantPiSessionName,
  type NewPiSessionMode,
} from "../domain/newPiSessionModes";

interface LaunchChoices<Overrides> {
  overrides?: Overrides;
  canLand?: () => boolean;
}

interface PromptLaunch<Overrides> extends LaunchChoices<Overrides> {
  label: string;
  sessionName: string;
  initialPrompt: string;
}

interface ManualLaunchInput<Intake, Overrides, Epic> {
  mode: NewPiSessionMode;
  overrides?: Overrides;
  implementationOverrides?: Overrides;
  epic?: Epic;
  guidedCreateTaskIntake?: Intake;
  resumeSession?: PiResumeSessionSummary;
}

interface ManualLaunchPorts<Intake, Overrides, Epic> {
  startCreateTask(
    intake: Intake,
    overrides?: Overrides,
    implementationOverrides?: Overrides,
  ): Promise<unknown>;
  isResumeOpen(path: string): boolean;
  captureFocus(): () => boolean;
  buildEpicPrompt(epic: Epic): Promise<string>;
  close(): void;
  startOrdinary(
    options: LaunchChoices<Overrides> & { resumeSession?: PiResumeSessionSummary },
  ): void;
  startEpic(epic: Epic, options: PromptLaunch<Overrides>): void;
}

export async function launchManualSession<Intake, Overrides, Epic>(
  {
    mode,
    overrides,
    implementationOverrides,
    epic,
    guidedCreateTaskIntake,
    resumeSession,
  }: ManualLaunchInput<Intake, Overrides, Epic>,
  ports: ManualLaunchPorts<Intake, Overrides, Epic>,
): Promise<void> {
  if (mode === "create-task") {
    if (!guidedCreateTaskIntake) throw new Error("Create task intake is missing.");
    await ports.startCreateTask(guidedCreateTaskIntake, overrides, implementationOverrides);
    ports.close();
    return;
  }

  if (mode === "resume") {
    if (!resumeSession?.path.trim()) throw new Error("Choose a session to resume.");
    if (ports.isResumeOpen(resumeSession.path)) {
      throw new Error("This session is already open. Choose another session to resume.");
    }
    ports.close();
    ports.startOrdinary({ resumeSession });
    return;
  }

  const canLand = ports.captureFocus();
  const initialPrompt =
    mode === "epic-assistant" && epic ? await ports.buildEpicPrompt(epic) : undefined;
  ports.close();
  if (mode === "epic-assistant" && epic && initialPrompt) {
    ports.startEpic(epic, {
      overrides,
      canLand,
      label: buildEpicAssistantPiSessionLabel(),
      sessionName: buildEpicAssistantPiSessionName(),
      initialPrompt,
    });
  } else {
    ports.startOrdinary({ overrides, canLand });
  }
}

export interface RepairDialogSnapshot {
  generation: number;
  mounted: boolean;
  workspaceRoot?: string;
}

interface RepairLaunchPorts<Overrides> {
  readLifetime(): RepairDialogSnapshot;
  currentWorkspace(): string | null | undefined;
  buildPrompt(): Promise<string>;
  close(): void;
  start(options: PromptLaunch<Overrides>): void;
}

export async function launchRepairSession<Overrides>(
  {
    label,
    workspaceRoot,
    overrides,
  }: { label: string; workspaceRoot: string; overrides?: Overrides },
  ports: RepairLaunchPorts<Overrides>,
): Promise<void> {
  const { generation } = ports.readLifetime();
  let initialPrompt: string;
  try {
    initialPrompt = await ports.buildPrompt();
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
  const current = ports.readLifetime();
  if (!current.mounted || generation !== current.generation) return;
  if (current.workspaceRoot !== workspaceRoot || ports.currentWorkspace() !== workspaceRoot) {
    throw new Error("The repair workspace changed. Cancel and open repair again.");
  }
  ports.close();
  ports.start({ overrides, label, sessionName: label, initialPrompt });
}
