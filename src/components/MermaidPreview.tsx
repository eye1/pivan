import { useEffect, useState } from "react";
import { renderMermaid } from "./mermaidRenderer";

type Result = { source: string } & ({ image: string } | { error: string });

export function MermaidPreview({ source }: { source: string }) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    let cancelled = false;
    void renderMermaid(source).then(
      (image) => {
        if (!cancelled) setResult({ source, image });
      },
      (error: unknown) => {
        if (!cancelled) {
          setResult({
            source,
            error:
              error instanceof Error && error.message.startsWith("This ")
                ? error.message
                : "Unable to render this Mermaid diagram. Check its syntax or supported features.",
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [source]);

  const current = result?.source === source ? result : null;
  return (
    <figure className="mermaid-preview" aria-label="Mermaid diagram">
      {!current && <p role="status">Rendering diagram…</p>}
      {current && "image" in current && (
        <div className="mermaid-preview-scroll" tabIndex={0} aria-label="Diagram scroll area">
          <img
            src={current.image}
            alt="Rendered Mermaid diagram"
            onError={() => setResult({ source, error: "Unable to display this Mermaid diagram." })}
          />
        </div>
      )}
      {current && "error" in current && <p role="alert">{current.error}</p>}
      <details open={current !== null && "error" in current}>
        <summary>Mermaid source</summary>
        <pre>
          <code>{source}</code>
        </pre>
      </details>
    </figure>
  );
}
