/**
 * SimpleDiff — renders raw edit-diff text with +/- line colouring.
 * Used for the editDiff payload from the agent sidecar.
 */
export function SimpleDiff({ text }: { text: string }) {
  return (
    <pre className="pi-entry-pre pi-diff-pre">
      {text.split("\n").map((line, i) => {
        const m = line.charAt(0);
        let cls = "pi-dl";
        if (m === "+") cls += " pi-dl-add";
        else if (m === "-") cls += " pi-dl-del";
        else if (line.substring(1).trim() === "...") cls += " pi-dl-skip";
        else cls += " pi-dl-ctx";
        return (
          <div key={i} className={cls}>
            {line}
          </div>
        );
      })}
    </pre>
  );
}

/**
 * DiffRenderer — renders tool-result diff content with format detection.
 * Supports pi CLI format (+/- prefixed with line numbers) and unified diff format.
 */
export function DiffRenderer({ content }: { content: string }) {
  const lines = content.split("\n");
  const isPiFormat = lines.some((l) => /^[+\- ]\s*\d/.test(l));

  if (isPiFormat) {
    // Pi CLI format: "+N text" / "-N text" / " N text" / " ..."
    return (
      <pre className="pi-entry-pre pi-diff-pre">
        {lines.map((line, i) => {
          const marker = line.charAt(0);
          const rest = line.substring(1);
          let cls = "pi-dl";
          if (marker === "+") cls += " pi-dl-add";
          else if (marker === "-") cls += " pi-dl-del";
          else if (rest.trim() === "...") cls += " pi-dl-skip";
          else cls += " pi-dl-ctx";
          return (
            <div key={i} className={cls}>
              {line}
            </div>
          );
        })}
      </pre>
    );
  }

  // Fallback: unified diff format (@@ hunks)
  return (
    <pre className="pi-entry-pre pi-diff-pre">
      {lines.map((line, i) => {
        let cls = "pi-dl";
        if (line.startsWith("@@")) cls += " pi-dl-hunk";
        else if (line.startsWith("---") || line.startsWith("+++")) cls += " pi-dl-header";
        else if (line.startsWith("+")) cls += " pi-dl-add";
        else if (line.startsWith("-")) cls += " pi-dl-del";
        else cls += " pi-dl-ctx";
        return (
          <div key={i} className={cls}>
            {line}
          </div>
        );
      })}
    </pre>
  );
}
