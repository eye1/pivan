/**
 * Parse the pi CLI diff format into original/modified strings for Monaco DiffEditor.
 *
 * Input format (from compute_edit_diff in pi_rpc_ops.rs):
 *   ── file_path
 *   -1 old line
 *   +1 new line
 *   ── edit 2
 *   -2 more old
 *   +2 more new
 *
 * Output: { original: string, modified: string }
 */
export function parseEditDiff(diffText: string): { original: string; modified: string } {
  const origLines: string[] = [];
  const modLines: string[] = [];
  for (const line of diffText.split("\n")) {
    const m = line.match(/^([+\- ])\s*\d*\s*(.*)$/);
    if (m) {
      const marker = m[1];
      const text = m[2];
      if (marker === "-") origLines.push(text);
      else if (marker === "+") modLines.push(text);
      else { origLines.push(text); modLines.push(text); }
    } else {
      origLines.push(line);
      modLines.push(line);
    }
  }
  return { original: origLines.join("\n"), modified: modLines.join("\n") };
}
