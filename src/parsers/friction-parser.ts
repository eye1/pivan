export interface FrictionEntry {
  heading: string;
  body: string;
  scope: string | null;
  routedTo: string | null;
}

/** Extract canonical findings, not body bullets or fenced example headings. */
export function parseFrictionEntries(content: string | null): FrictionEntry[] {
  if (!content) return [];

  const entries: FrictionEntry[] = [];
  let current: FrictionEntry | null = null;
  let body: string[] = [];
  const finishEntry = () => {
    if (current) current.body = body.join("\n").trim();
    body = [];
  };
  let fence: { marker: string; length: number } | null = null;
  for (const line of content.split(/\r?\n/)) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (current) body.push(line);
      if (
        delimiter &&
        delimiter[1][0] === fence.marker &&
        delimiter[1].length >= fence.length &&
        delimiter[2].trim() === ""
      ) {
        fence = null;
      }
      continue;
    }
    if (delimiter && (delimiter[1][0] === "~" || !delimiter[2].includes("`"))) {
      if (current) body.push(line);
      fence = { marker: delimiter[1][0], length: delimiter[1].length };
      continue;
    }
    if (/^### \d{4}-\d{2}-\d{2} \d{2}:\d{2} — \S.*$/.test(line)) {
      finishEntry();
      current = { heading: line, body: "", scope: null, routedTo: null };
      entries.push(current);
    } else if (current) {
      body.push(line);
      if (line.startsWith("- Scope: ")) current.scope = line.slice("- Scope: ".length);
      if (line.startsWith("- Routed to: ")) current.routedTo = line.slice("- Routed to: ".length);
    }
  }
  finishEntry();
  return entries;
}

/** Count all canonical findings, including routed entries. */
export function countFrictionEntries(content: string | null): number {
  return parseFrictionEntries(content).length;
}
