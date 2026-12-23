export function piToolPathSpellings(toolName: string, raw: string): string[] {
  if (toolName === "write" || raw.startsWith("file://")) return [raw];
  const variants = (path: string) => {
    const decomposed = path.normalize("NFD");
    return [
      path,
      path.replace(/ (AM|PM)\./gi, "\u202f$1."),
      decomposed,
      path.replace(/'/g, "\u2019"),
      decomposed.replace(/'/g, "\u2019"),
    ];
  };
  return [
    ...new Set([
      ...variants(raw),
      ...variants(raw.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ")),
    ]),
  ];
}
