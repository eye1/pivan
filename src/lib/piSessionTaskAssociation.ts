export interface PiSessionTaskAssociationReference {
  id?: string | null;
  rpcSessionId?: string | null;
  label?: string | null;
  path?: string | null;
}

const GUIDED_CREATE_TASK_SESSION_ID_PATTERN = /(^|[^a-z0-9])guided-create-task-[a-z0-9-]+/i;
const GUIDED_CREATE_TASK_LABEL_PATTERN = /^\s*Create task(?:\s*·|\s+)/i;

function hasGuidedCreateTaskSessionId(value: string | null | undefined): boolean {
  return Boolean(value && GUIDED_CREATE_TASK_SESSION_ID_PATTERN.test(value));
}

/**
 * Guided Create task sessions gather a future task contract and may mention many
 * existing tasks during duplicate/context scans. They are not task-running
 * sessions unless a separate explicit task context says so.
 */
export function isGuidedCreateTaskSessionReference(
  reference: PiSessionTaskAssociationReference,
): boolean {
  return (
    hasGuidedCreateTaskSessionId(reference.id) ||
    hasGuidedCreateTaskSessionId(reference.rpcSessionId) ||
    hasGuidedCreateTaskSessionId(reference.label) ||
    GUIDED_CREATE_TASK_LABEL_PATTERN.test(reference.label ?? "")
  );
}
