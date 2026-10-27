/** Document-local safety observations only; never retains draft text or credentials. */
const owners = new Map<symbol, { name: string; unsafe: boolean }>();
let mutations = 0;
export function observeFrontendResetSafety(name: string, unsafe: boolean) {
  const key = Symbol(name);
  owners.set(key, { name, unsafe });
  mutations += 1;
  return () => {
    owners.delete(key);
    mutations += 1;
  };
}
export function blockFrontendReset() {
  return observeFrontendResetSafety("mutation", true);
}
export async function withFrontendResetBlocked<T>(operation: () => Promise<T>): Promise<T> {
  const release = blockFrontendReset();
  try {
    return await operation();
  } finally {
    release();
  }
}
export function frontendResetSafetyVersion() {
  return mutations;
}
export function frontendResetOwnersSafe() {
  return (
    Array.from(owners.values()).some((owner) => owner.name === "session-drafts") &&
    Array.from(owners.values()).every((owner) => !owner.unsafe)
  );
}

/** Open nonrecoverable forms are conservatively refused, including empty forms.
 * Inspect live values at the effect boundary, not just a previous React commit.
 */
export function frontendResetDomSafe(root: Document = document) {
  if (
    root.querySelector(
      '[role="dialog"], dialog[open], form, [contenteditable="true"], .pi-pending-attachments',
    )
  )
    return false;
  return !Array.from(
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"),
  ).some(
    (input) =>
      !input.readOnly &&
      !["checkbox", "radio", "button", "submit", "range", "hidden"].includes(input.type) &&
      input.value.length > 0,
  );
}
