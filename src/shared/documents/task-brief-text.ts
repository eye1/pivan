// Presentation-only cleanup for the task brief; raw checklist/plan text is never rewritten.

const MARKDOWN_LINK = /(!?)\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function isLocalTarget(target: string) {
  return target !== "" && !target.startsWith("#") && !URL_SCHEME.test(target);
}

function hasLocalLink(sentence: string) {
  return [...sentence.matchAll(MARKDOWN_LINK)].some((match) => isLocalTarget(match[3]!));
}

/** Shows every markdown link or image as its label (or alt text). */
export function stripMarkdownLinks(text: string) {
  return text.replace(MARKDOWN_LINK, (_match, _bang: string, label: string) => label);
}

/**
 * Drops sentences whose purpose is a pointer to a local file (an evidence link) and shows any
 * other markdown link as its label. Text without links is returned unchanged.
 */
export function cleanBriefText(text: string) {
  if (!text.includes("](")) return text;
  // Split between a sentence end and the next sentence, not inside a link target.
  const sentences = text.split(/(?<=[.!?])(?![^(]*\))\s+/);
  return sentences
    .filter((sentence) => !hasLocalLink(sentence))
    .map(stripMarkdownLinks)
    .join(" ")
    .trim();
}
