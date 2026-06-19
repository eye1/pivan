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
