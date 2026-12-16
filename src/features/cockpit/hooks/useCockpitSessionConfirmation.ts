import { useCallback, useEffect, useRef, useState } from "react";
import { useAppDispatch } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { launchCockpitSession, type CockpitLaunchPorts } from "../application/cockpitSessionLaunch";

type Pending<Request> = Request & { generation: number };

export function useCockpitSessionConfirmation<Request extends object>() {
  const dispatch = useAppDispatch();
  const [pending, setPending] = useState<Pending<Request> | null>(null);
  const attempt = useRef({ generation: 0, submitting: false });
  useEffect(() => {
    const active = attempt.current;
    return () => {
      active.generation += 1;
    };
  }, []);
  const request = useCallback((snapshot: Request) => {
    if (attempt.current.submitting) return;
    setPending({ ...snapshot, generation: ++attempt.current.generation });
  }, []);
  const cancel = () => {
    attempt.current.generation += 1;
    setPending(null);
  };
  const start = <Current, Template>(
    ports: Omit<
      CockpitLaunchPorts<Pending<Request>, Current, Template>,
      "onLaunched" | "reportError"
    >,
  ) =>
    launchCockpitSession(pending, attempt.current, {
      ...ports,
      onLaunched: cancel,
      reportError: (message) => dispatch(workspaceErrorSet(message)),
    });
  return { pending, request, cancel, start };
}
