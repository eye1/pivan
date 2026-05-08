import type { HarnessGuiEvent } from "../../types";

export function makeHarnessGuiEvent(overrides: Partial<HarnessGuiEvent> = {}): HarnessGuiEvent {
  return {
    version: 1,
    eventType: "files-updated",
    taskPath: null,
    filePaths: [],
    primaryPath: null,
    note: null,
    harnessSessionId: null,
    harnessSessionLabel: null,
    guiTerminalSessionId: null,
    ...overrides,
  };
}
