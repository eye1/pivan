import { isReadEquivalentTool } from "../lib/pi";
import { sessionToolOutputPreview } from "../lib/sessionToolOutputPreview";

/** Shared output stays full unless its caller explicitly selects the Session policy. */
export function PiToolOutput({
  content,
  toolName,
  sessionPreview = false,
}: {
  content: string;
  toolName?: string;
  sessionPreview?: boolean;
}) {
  const eligible =
    sessionPreview &&
    toolName !== "write" &&
    toolName !== "edit" &&
    !isReadEquivalentTool(toolName);
  const { preview, omittedLineCount } = eligible
    ? sessionToolOutputPreview(content)
    : { preview: content, omittedLineCount: 0 };
  return (
    <>
      <pre className="pi-entry-pre">{preview}</pre>
      {omittedLineCount > 0 && (
        <div className="pi-tool-output-omitted muted">
          {omittedLineCount} more {omittedLineCount === 1 ? "line" : "lines"} · Full output in AI
          Trace
        </div>
      )}
    </>
  );
}
