import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useAppStore } from "../../../store/hooks";
import type { AppDispatch } from "../../../store/store";
import { piRpcSessionLabelChanged } from "../../../store/slices/harnessSlice";
import type { LaunchLifetime } from "../application/index";
import { openOrdinaryPiSession, type OrdinarySessionBindings } from "../adapters/ordinaryPiSession";
import type { PiSessionTabInfo, RegisteredPiSessionTab } from "../domain/shellModel";
import type { PiSessionShellContextValue } from "./usePiSessionShell";

export { generateDefaultSessionName } from "../adapters/ordinaryPiSession";

export function useRenamePiSession(
  dispatch: AppDispatch,
  registeredPiTabs: RegisteredPiSessionTab[],
  setPiTabs: Dispatch<SetStateAction<PiSessionTabInfo[]>>,
) {
  return useCallback<PiSessionShellContextValue["renamePiSession"]>(
    (sessionId, newName) => {
      const registered = registeredPiTabs.find((tab) => tab.sessionId === sessionId);
      if (registered?.cockpitSessionId !== undefined) {
        dispatch(
          piRpcSessionLabelChanged({
            cockpitSessionId: registered.cockpitSessionId,
            label: newName,
          }),
        );
      }
      setPiTabs((prev) => {
        const existing = prev.find((tab) => tab.sessionId === sessionId);
        if (existing) {
          return prev.map((tab) =>
            tab.sessionId === sessionId ? { ...tab, label: newName } : tab,
          );
        }
        return [
          ...prev,
          {
            sessionId,
            cockpitSessionId: registered?.cockpitSessionId ?? null,
            label: newName,
          },
        ];
      });
    },
    [dispatch, registeredPiTabs, setPiTabs],
  );
}

interface OpenSessionBindings extends Omit<
  OrdinarySessionBindings,
  "getState" | "focus" | "lifetimes"
> {
  setPiFocusCounter: Dispatch<SetStateAction<number>>;
  responseReadinessBySessionIdRef: RefObject<Map<string, LaunchLifetime>>;
}

export function useOpenPiSession({
  dispatch,
  workspaceSummary,
  defaultPiModel,
  defaultPiThinkingLevel,
  setPiTabs,
  setPiFocusCounter,
  responseReadinessBySessionIdRef,
}: OpenSessionBindings) {
  const { getState } = useAppStore();
  return useCallback<PiSessionShellContextValue["openPiSession"]>(
    (options) =>
      openOrdinaryPiSession(options, {
        dispatch,
        getState,
        workspaceSummary,
        defaultPiModel,
        defaultPiThinkingLevel,
        setPiTabs,
        focus: () => setPiFocusCounter((c) => c + 1),
        lifetimes: responseReadinessBySessionIdRef.current,
      }),
    [
      dispatch,
      getState,
      workspaceSummary,
      defaultPiModel,
      defaultPiThinkingLevel,
      setPiTabs,
      setPiFocusCounter,
      responseReadinessBySessionIdRef,
    ],
  );
}
