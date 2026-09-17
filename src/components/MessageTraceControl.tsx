import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import {
  aiActivityMessageTarget,
  type AiActivityMessageTarget,
} from "../lib/aiActivityMessageIdentity";
import { AiTraceControl } from "./AiTraceControl";

export function MessageTraceControl({
  entry,
  onInspect,
}: {
  entry: PiRpcActivityEntry;
  onInspect?: (target: AiActivityMessageTarget) => void;
}) {
  const target = aiActivityMessageTarget(entry);
  if (!target || !onInspect) return null;
  const label = target.category === "assistant" ? "Assistant reply" : "Thinking";
  return (
    <AiTraceControl label={`Open ${label} in AI Trace`} onInspect={() => onInspect(target)}>
      AI Trace
    </AiTraceControl>
  );
}
