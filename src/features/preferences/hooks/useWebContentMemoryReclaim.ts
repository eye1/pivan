import { useEffect, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import { selectOpenTabs } from "../../editor/state/tabsSelectors";
import {
  cleanupStalePiRpcChildren,
  getMemorySnapshot,
  restartAppForMemoryReclaim,
} from "../../../services/workspace";
import { createMemoryReclaim, type MemoryReclaimFacts } from "../application/memoryReclaim";

export function useWebContentMemoryReclaim(ready: boolean) {
  const [facts, setFacts] = useState<MemoryReclaimFacts>({
    status: "idle",
    error: null,
    pressure: null,
    stalePiCleanupSummary: null,
  });
  const store = useStore<RootState>();
  const [reclaim] = useState(() =>
    createMemoryReclaim({
      snapshot: getMemorySnapshot,
      cleanup: cleanupStalePiRpcChildren,
      restart: restartAppForMemoryReclaim,
      safetyState: () => {
        const state = store.getState();
        return {
          piRpcSessions: state.piRpc.sessions,
          registeredCockpitSessionIds: state.harness.piRpcSessionIds,
          openTabs: selectOpenTabs(state),
        };
      },
      publish: (update) => setFacts((previous) => ({ ...previous, ...update })),
    }),
  );
  useEffect(() => () => reclaim.dispose(), [reclaim]);
  return {
    ...facts,
    requestConfirmation: () => setFacts((previous) => ({ ...previous, status: "confirming" })),
    cancel: () => reclaim.cancel(),
    confirm: () => reclaim.confirm(facts.status === "confirming", ready),
  };
}
