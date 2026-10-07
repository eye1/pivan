import { useState } from "react";
import {
  controlMergeDelegation,
  type MergeControlInspection,
} from "../../../services/mergeDelegation";
import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import { formatError } from "../../../lib/format";

/** Local confirmation snapshot, not another persisted task-domain owner. */
export function useMergeDelegation(taskPath: string, request: KanbanRemoteCiRequest) {
  const [inspection, setInspection] = useState<MergeControlInspection | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const stale = Boolean(
    inspection && inspection.generation < (request.mergeDelegation?.generation ?? 0),
  );
  const currentInspection = stale ? null : inspection;
  async function act(action: "inspect" | "grant" | "revoke") {
    if (pending || (action !== "inspect" && !currentInspection)) return;
    setPending(true);
    try {
      const result = await controlMergeDelegation({
        taskPath,
        requestId: request.requestId,
        action,
        expectedHead: inspection?.headSha ?? request.requiredSha,
        baseBranch: inspection?.baseBranch ?? "unknown",
        generation: String(inspection?.generation ?? 0),
      });
      setInspection(result);
      setMessage(`${result.state}: ${result.message}`);
    } catch (error) {
      setInspection(null);
      setMessage(formatError(error, "merge delegation; inspect before deciding again"));
    } finally {
      setPending(false);
    }
  }
  return {
    inspection: currentInspection,
    pending,
    message: stale
      ? "Saved control advanced; stale acknowledgment is not current authority. Inspect again."
      : message,
    act,
  };
}
