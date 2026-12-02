import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { recoverStreamingToolInput } from "../../../shared/aiSessionContext";
import { toolKeyFromCompact } from "../../../shared/piToolIdentity";

export interface NohupCalls {
  count: number;
  matchingIds: string[];
  mostRecentId: string | null;
  unavailableInputs: number;
  fullHistoryCoverage: "unknown";
}

interface CommandEvidence {
  name: string | undefined;
  command: string | null;
  authority: number;
  ts: number;
}

function commandFromInput(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const command = (input as Record<string, unknown>).command;
  return typeof command === "string" ? command : null;
}

const NOHUP_MARKER = /(^|[^A-Za-z0-9_.-])nohup(?=$|[^A-Za-z0-9_.-])/;

export function deriveNohupCalls(activity: PiRpcActivityEntry[]): NohupCalls {
  const calls = new Map<string, CommandEvidence>();
  let unidentifiedInputs = 0;
  function retain(id: string | null, evidence: CommandEvidence) {
    if (!id?.trim()) {
      if (!evidence.name || evidence.name.toLowerCase() === "bash") unidentifiedInputs++;
      return;
    }
    const previous = calls.get(id);
    if (!previous || evidence.authority >= previous.authority) calls.set(id, evidence);
  }
  for (const entry of activity) {
    if (entry.type === "tool-use") {
      retain(entry.id, {
        name: entry.name,
        command: commandFromInput(entry.input),
        authority: 3,
        ts: entry.ts,
      });
    } else if (entry.type === "tool-call-streaming") {
      retain(entry.id, {
        name: entry.name || undefined,
        command: commandFromInput(recoverStreamingToolInput(entry.partialArgs)),
        authority: 1,
        ts: entry.ts,
      });
    } else if (entry.type === "tool-result" || entry.type === "tool-output-streaming") {
      retain(entry.toolUseId, {
        name: entry.toolName,
        command: null,
        authority: 0,
        ts: entry.ts,
      });
    } else if (entry.type === "compact") {
      if (entry.originalType === "tool-use") {
        const hydrated = entry.hydratedEntry?.type === "tool-use" ? entry.hydratedEntry : null;
        const id =
          entry.toolUseId ?? (entry.id.startsWith("tool-use:") ? toolKeyFromCompact(entry) : null);
        retain(id, {
          name: entry.toolName ?? hydrated?.name,
          command: hydrated
            ? commandFromInput(hydrated.input)
            : entry.toolInputDetailSource === "command" && typeof entry.detail === "string"
              ? entry.detail
              : null,
          authority: hydrated ? 3 : 2,
          ts: entry.ts,
        });
      } else if (
        entry.originalType === "tool-result" ||
        entry.originalType === "tool-call-streaming"
      ) {
        retain(entry.toolUseId ?? null, {
          name: entry.toolName,
          command: null,
          authority: 0,
          ts: entry.ts,
        });
      }
    }
  }
  const matchingIds: string[] = [];
  let unavailableInputs = unidentifiedInputs;
  for (const [id, evidence] of [...calls].sort((a, b) => b[1].ts - a[1].ts)) {
    if (evidence.name && evidence.name.toLowerCase() !== "bash") continue;
    if (!evidence.name || evidence.command === null) unavailableInputs++;
    else if (NOHUP_MARKER.test(evidence.command)) matchingIds.push(id);
  }
  return {
    count: matchingIds.length,
    matchingIds,
    mostRecentId: matchingIds[0] ?? null,
    unavailableInputs,
    fullHistoryCoverage: "unknown",
  };
}
