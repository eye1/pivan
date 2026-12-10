const MARKDOWN_LINK = /(!?)\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function isLocalTarget(target: string) {
  return target !== "" && !target.startsWith("#") && !URL_SCHEME.test(target);
}

function hasLocalLink(sentence: string) {
  return [...sentence.matchAll(MARKDOWN_LINK)].some((match) => isLocalTarget(match[3]!));
}

export function stripMarkdownLinks(text: string) {
  return text.replace(MARKDOWN_LINK, (_match, _bang: string, label: string) => label);
}

export function cleanBriefText(text: string) {
  if (!text.includes("](")) return text;
  const sentences = text.split(/(?<=[.!?])(?![^(]*\))\s+/);
  return sentences
    .filter((sentence) => !hasLocalLink(sentence))
    .map(stripMarkdownLinks)
    .join(" ")
    .trim();
}
