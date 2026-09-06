/** Count canonical finding headings, not their body bullets or fenced examples. */
export function countFrictionEntries(content: string | null): number {
  if (!content) return 0;

  let count = 0;
  let fence: { marker: string; length: number } | null = null;
  for (const line of content.split(/\r?\n/)) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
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
      fence = { marker: delimiter[1][0], length: delimiter[1].length };
      continue;
    }
    if (/^### \d{4}-\d{2}-\d{2} \d{2}:\d{2} — \S.*$/.test(line)) count += 1;
  }
  return count;
}
