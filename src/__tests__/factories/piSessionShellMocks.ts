import { vi } from "vitest";
import type { PiSessionShellContextValue } from "../../features/session-launch/hooks/usePiSessionShell";

/** An inactive shell with per-instance spies; module registration stays in the consumer. */
export function createPiSessionShellMock(overrides: Partial<PiSessionShellContextValue> = {}) {
  const {
    openPiSession,
    selectPiSession,
    setSessionListInteraction,
    renamePiSession,
    closePiSession,
    registerHarnessHost,
    ...stateOverrides
  } = overrides;
  const initialState = structuredClone({
    tabs: [],
    activePiSessionId: null,
    effectiveActivePiSessionId: null,
    activeTab: null,
    focusCounter: 0,
    canOpenPiSession: true,
    ...stateOverrides,
  });
  const actions = {
    openPiSession: vi.fn<PiSessionShellContextValue["openPiSession"]>(
      openPiSession ?? (() => null),
    ),
    selectPiSession: vi.fn<PiSessionShellContextValue["selectPiSession"]>(
      selectPiSession ?? (() => {}),
    ),
    setSessionListInteraction: vi.fn<PiSessionShellContextValue["setSessionListInteraction"]>(
      setSessionListInteraction ?? (() => {}),
    ),
    renamePiSession: vi.fn<PiSessionShellContextValue["renamePiSession"]>(
      renamePiSession ?? (() => {}),
    ),
    closePiSession: vi.fn<PiSessionShellContextValue["closePiSession"]>(
      closePiSession ?? (async () => {}),
    ),
    registerHarnessHost: vi.fn<PiSessionShellContextValue["registerHarnessHost"]>(
      registerHarnessHost ?? (() => {}),
    ),
  };
  const value = {
    ...structuredClone(initialState),
    ...actions,
  } satisfies PiSessionShellContextValue;

  return {
    value,
    reset() {
      Object.values(actions).forEach((mock) => mock.mockReset());
      Object.assign(value, structuredClone(initialState), actions);
    },
  };
}
