const failures = {
  start: ["", "did not start", "may not have started", "starting"],
  resume: ["", "did not resume", "may not have resumed", "resuming"],
  review: [" review", "did not start", "may not have started", "starting"],
  friction: [" friction check", "did not start", "may not have started", "starting"],
  "approve-chain": [" chain", "was not approved", "may not have been approved", "approving"],
  revoke: [" chain", "was not revoked", "may not have been revoked", "revoking"],
} as const;

export function errorReason(error: unknown): string {
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
}

export function startFailureMessage({
  taskPath,
  action = "start",
  status,
  reason = "The app gave no reason.",
}: {
  taskPath?: string;
  action?: keyof typeof failures;
  status: string;
  reason?: string;
}) {
  const task = taskPath?.match(/\/(T\d+)[^/]*\/?$/)?.[1] ?? "The requested task";
  const [subject, didNot, mayNot, again] = failures[action];
  if (status === "skipped" || status === "rejected")
    return `${task}${subject} ${didNot}: ${reason}`;
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
  return `${task}${subject} ${mayNot}: ${sentence} Check its session before ${again} it again.`;
}
