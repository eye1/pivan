export function isModelIdentity(value: string): boolean {
  return /^[\x21-\x2e\x30-\x7e]+\/[\x21-\x7e]+$(?![\s\S])/.test(value);
}

export function formatTaskModel(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const identity = value.replace(
    / \((?:App Settings default|explicit Start override|Pi current model)\)$/i,
    "",
  );
  return isModelIdentity(identity) ? identity : "Unknown";
}
