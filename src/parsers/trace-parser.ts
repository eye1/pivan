import type { ParsedTraceDocument, ParsedTraceEntry } from "../types";

// ---------------------------------------------------------------------------
// Trace parsing
// ---------------------------------------------------------------------------

export function parseTraceDocument(content: string): ParsedTraceDocument {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const entries: ParsedTraceEntry[] = [];
  const introLines: string[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  const flushEntry = () => {
    if (currentHeading !== null) {
      entries.push({ heading: currentHeading, body: currentBody.join("\n").trim(), sourceIndex: entries.length });
    }
  };

  for (const line of lines) {
    const heading = extractTraceEntryHeading(line);
    if (heading) {
      flushEntry();
      currentHeading = heading;
      currentBody = [];
      continue;
    }
    if (currentHeading === null) {
      introLines.push(line);
    } else {
      currentBody.push(line);
    }
  }

  flushEntry();

  return {
    intro: sanitizeTraceIntro(introLines.join("\n")),
    entries,
    hasStructuredSurface: entries.length > 0,
  };
}

export function extractTraceEntryHeading(line: string) {
  const headingMatch = line.match(/^#{2,6}\s+(.+)$/);
  if (!headingMatch) return null;
  const heading = headingMatch[1].trim();
  return isLikelyTraceEntryHeading(heading) ? heading : null;
}

export function isLikelyTraceEntryHeading(heading: string) {
  return /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?\s+—\s+.+$/.test(heading);
}

export function sanitizeTraceIntro(intro: string) {
  return intro
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("←") && !trimmed.startsWith("# Trace —");
    })
    .join("\n")
    .trim();
}

export function parseTraceEntryHeading(heading: string) {
  const match = heading.match(/^(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)\s+—\s+(.+)$/);
  if (!match) return { timestamp: null, note: heading };
  return { timestamp: match[1], note: match[2] };
}

export function buildNewestFirstTraceEntries(entries: ParsedTraceEntry[]) {
  return [...entries].sort((left, right) => {
    const leftTs = normalizeTraceTimestamp(parseTraceEntryHeading(left.heading).timestamp);
    const rightTs = normalizeTraceTimestamp(parseTraceEntryHeading(right.heading).timestamp);

    if (leftTs && rightTs && leftTs !== rightTs) return rightTs.localeCompare(leftTs);
    if (leftTs && !rightTs) return -1;
    if (!leftTs && rightTs) return 1;
    return right.sourceIndex - left.sourceIndex;
  });
}

export function normalizeTraceTimestamp(timestamp: string | null) {
  if (!timestamp) return null;
  return timestamp.length === 10 ? `${timestamp} 00:00` : timestamp;
}
