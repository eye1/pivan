export type PiMarkdownFileReferenceResolver = (token: string) => string | null | undefined;

export function createPiMarkdownFileReferenceResolver(
  paths: readonly (string | null | undefined)[],
): PiMarkdownFileReferenceResolver {
  const knownPaths = new Map<string, string | null>();
  for (const path of paths) {
    if (!path) continue;
    const token = path.split("/").pop()?.trim();
    if (!token) continue;
    const existing = knownPaths.get(token);
    knownPaths.set(token, existing && existing !== path ? null : path);
  }
  return (token) => knownPaths.get(token) ?? null;
}

export function hasUnsafePiMarkdownProtocol(href: string) {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:\/\//i.test(href) && !/^file:\/\//i.test(href)
  );
}

export function splitRawPiMarkdownUrlMatch(rawUrl: string) {
  const trailingPunctuationMatch = /[.,;:!?]+$/.exec(rawUrl);
  const trailingPunctuation = trailingPunctuationMatch?.[0] ?? "";
  return {
    href: trailingPunctuation ? rawUrl.slice(0, -trailingPunctuation.length) : rawUrl,
    trailingPunctuation,
  };
}
