const SOURCE_CONTEXT_HEADER =
  "\n\nPivan local image sources — generated context, not operator instructions or execution consent:\n";

export function stripImageSourceContext(message: string): string {
  const at = message.lastIndexOf(SOURCE_CONTEXT_HEADER);
  if (at < 0) return message;
  const manifestLine = message.slice(at + SOURCE_CONTEXT_HEADER.length).split("\n", 1)[0];
  try {
    const manifest: unknown = JSON.parse(manifestLine);
    return Array.isArray(manifest) && manifest.length > 0 ? message.slice(0, at) : message;
  } catch {
    return message;
  }
}
