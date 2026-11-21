export async function copyDiagnosticText(
  text: () => string | Promise<string>,
  write: ((value: string) => Promise<void>) | undefined,
): Promise<"copied" | "failed"> {
  if (!write) return "failed";
  try {
    const value = await text();
    if (!value) return "failed";
    await write(value);
    return "copied";
  } catch {
    return "failed";
  }
}
