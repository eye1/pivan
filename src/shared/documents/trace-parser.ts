import type { ParsedTraceDocument, ParsedTraceEntry } from "../taskArtifacts";

// Trace parsing

export function parseTraceDocument(content: string): ParsedTraceDocument {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const entries: ParsedTraceEntry[] = [];
  const introLines: string[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];
  let fence: { marker: string; length: number } | null = null;

  const flushEntry = () => {
    if (currentHeading !== null) {
      entries.push({
        heading: currentHeading,
        body: currentBody.join("\n").trim(),
        sourceIndex: entries.length,
      });
    }
  };

  for (const line of lines) {
    // Fenced markdown is body/intro content, even when examples contain trace headings.
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    const wasInFence = fence !== null;
    if (fenceMatch) {
      const [, marker, suffix] = fenceMatch;
      if (fence) {
        if (marker[0] === fence.marker && marker.length >= fence.length && !suffix.trim()) {
          fence = null;
        }
      } else if (marker[0] !== "`" || !suffix.includes("`")) {
        fence = { marker: marker[0], length: marker.length };
      }
    }
    const heading = wasInFence || fence ? null : extractTraceEntryHeading(line);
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

function extractTraceEntryHeading(line: string) {
  const headingMatch = line.match(/^#{2,6}\s+(.+)$/);
  if (!headingMatch) return null;
  const heading = headingMatch[1].trim();
  return matchTraceEntryHeading(heading) ? heading : null;
}

function matchTraceEntryHeading(heading: string) {
  return heading.match(/^(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)(?:\s+—\s+(.+))?$/);
}

function sanitizeTraceIntro(intro: string) {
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
  const match = matchTraceEntryHeading(heading);
  if (!match) return { timestamp: null, note: heading };
  return { timestamp: match[1], note: match[2] ?? "" };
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

function normalizeTraceTimestamp(timestamp: string | null) {
  if (!timestamp) return null;
  return timestamp.length === 10 ? `${timestamp} 00:00` : timestamp;
}
