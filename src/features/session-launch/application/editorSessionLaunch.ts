import type { PiResumeSessionSummary } from "../../../types/piRpc";
import type { EpicAssistantTemplate } from "../domain/epicAssistantTemplates";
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

export type ManualLaunchInput<Intake, Overrides, Epic> = {
  sessionName?: string;
  overrides?: Overrides;
  epic?: Epic;
  guidedCreateTaskIntake?: Intake;
  resumeSession?: PiResumeSessionSummary;
} & (
  | { mode: "epic-assistant"; assistantTemplate: EpicAssistantTemplate }
  | { mode: Exclude<NewPiSessionMode, "epic-assistant">; assistantTemplate?: never }
);

interface ManualLaunchPorts<Intake, Overrides, Epic> {
  startCreateTask(intake: Intake, overrides?: Overrides): Promise<unknown>;
  isResumeOpen(path: string): boolean;
  captureFocus(): () => boolean;
  buildEpicPrompt(epic: Epic | undefined, template: EpicAssistantTemplate): Promise<string>;
  close(): void;
  startOrdinary(
    options: LaunchChoices<Overrides> & {
      sessionName?: string;
      resumeSession?: PiResumeSessionSummary;
    },
  ): void;
  startEpic(epic: Epic | undefined, options: PromptLaunch<Overrides>): void;
}

export async function launchManualSession<Intake, Overrides, Epic>(
  input: ManualLaunchInput<Intake, Overrides, Epic>,
  ports: ManualLaunchPorts<Intake, Overrides, Epic>,
): Promise<void> {
  const { sessionName, overrides, epic, guidedCreateTaskIntake, resumeSession } = input;
  if (input.mode === "create-task") {
    if (!guidedCreateTaskIntake) throw new Error("Create task intake is missing.");
    await ports.startCreateTask(guidedCreateTaskIntake, overrides);
    ports.close();
    return;
  }

  if (input.mode === "resume") {
    if (!resumeSession?.path.trim()) throw new Error("Choose a session to resume.");
    if (ports.isResumeOpen(resumeSession.path)) {
      throw new Error("This session is already open. Choose another session to resume.");
    }
    ports.close();
    ports.startOrdinary({ resumeSession });
    return;
  }

  const canLand = ports.captureFocus();
  const name = sessionName?.trim() || undefined;
  if (input.mode === "epic-assistant") {
    const initialPrompt = await ports.buildEpicPrompt(epic, input.assistantTemplate);
    if (!initialPrompt) throw new Error("Could not prepare the epic assistant prompt.");
    ports.close();
    ports.startEpic(epic, {
      overrides,
      canLand,
      label: name ?? buildEpicAssistantPiSessionLabel(),
      sessionName: name ?? buildEpicAssistantPiSessionName(),
      initialPrompt,
    });
    return;
  }

  ports.close();
  ports.startOrdinary({ overrides, canLand, sessionName: name });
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
  start(options: PromptLaunch<Overrides> & { defaultGroup: "repairCleanup" }): void;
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
  ports.start({
    overrides,
    label,
    sessionName: label,
    initialPrompt,
    defaultGroup: "repairCleanup",
  });
}
