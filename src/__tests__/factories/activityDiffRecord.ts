import type { DiffRecord } from "../../shared/cockpitFacts";
import type { AppDispatch } from "../../store/store";
import { diffRecordUpserted } from "../../store/slices/diffRecordsSlice";
import { toolUseEnded } from "../../features/session-interaction/state/piRpcSlice";

/** No inline activity payload/path/name: connected consumers must hydrate this record. */
export function makeActivityDiffRecord(overrides: Partial<DiffRecord> = {}): DiffRecord {
  return {
    id: "pi:1:guard-edit:/ws/src/guard-hydrated.ts",
    source: "pi-rpc-tool-result-diff",
    path: "/ws/src/guard-hydrated.ts",
    createdTs: 1000,
    before: "const beforeGuard = true;",
    after: "const afterGuard = true;",
    sessionId: 1,
    turnId: "guard-turn",
    toolCallId: "guard-edit",
    toolName: "edit",
    ...overrides,
  };
}

/** Ingest canonical facts, deliberately leaving hydration to the connected selector. */
export function ingestDiffBackedActivity(
  dispatch: AppDispatch,
  sessionId: string,
  record: DiffRecord,
) {
  dispatch(diffRecordUpserted(record));
  dispatch(
    toolUseEnded({
      sessionId,
      toolUseId: record.toolCallId!,
      content: "edit complete",
      isError: false,
      diffRecordId: record.id,
    }),
  );
}
