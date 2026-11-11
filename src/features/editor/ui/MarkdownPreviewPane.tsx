import { type RefObject, useMemo, useRef } from "react";
import type { OpenTab } from "../../../shared/editorTabs";
import { isChecklistPath, isTracePath } from "../../../parsers/path-helpers";
import { parseChecklistDocument } from "../../../shared/documents/checklist-parser";
import { parseTraceDocument } from "../../../shared/documents/trace-parser";
import { ChecklistStructuredPane } from "../../../shared/ui/StructuredChecklistPane";
import { TracePreviewPane } from "../../../shared/ui/StructuredTracePane";
import { MarkdownContent } from "../../../sharedComponents";
import { MarkdownSearchBar } from "../../../shared/ui/MarkdownSearchBar";

// MarkdownPreviewPane — used by EditorArea for normal .md file preview

export function MarkdownPreviewPane({
  tab,
  onOpenMarkdownLink,
  scrollRef,
}: {
  tab: OpenTab;
  onOpenMarkdownLink: (href: string | undefined) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const structuredChecklist = useMemo(
    () => (isChecklistPath(tab.path) ? parseChecklistDocument(tab.content) : null),
    [tab.path, tab.content],
  );
  const structuredTrace = useMemo(
    () => (isTracePath(tab.path) ? parseTraceDocument(tab.content) : null),
    [tab.path, tab.content],
  );

  // Skill metadata is YAML, not a Markdown setext heading. Source remains exact.
  const previewContent = useMemo(
    () =>
      tab.kind === "built-in" && tab.name.endsWith("/SKILL.md")
        ? tab.content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
        : tab.content,
    [tab.kind, tab.name, tab.content],
  );

  const localRef = useRef<HTMLDivElement | null>(null);
  const containerRef = scrollRef ?? localRef;

  if (structuredChecklist?.hasStructuredSurface) {
    return (
      <ChecklistStructuredPane
        tab={tab}
        document={structuredChecklist}
        onOpenMarkdownLink={onOpenMarkdownLink}
        mode="natural"
        scrollRef={containerRef}
      />
    );
  }

  if (structuredTrace?.hasStructuredSurface) {
    return (
      <TracePreviewPane
        tab={tab}
        document={structuredTrace}
        onOpenMarkdownLink={onOpenMarkdownLink}
        scrollRef={containerRef}
      />
    );
  }

  return (
    <div className="markdown-preview-wrapper" ref={containerRef}>
      <MarkdownSearchBar containerRef={containerRef} />
      <div className="markdown-preview">
        <MarkdownContent
          tab={tab}
          content={previewContent}
          onOpenMarkdownLink={onOpenMarkdownLink}
        />
      </div>
    </div>
  );
}
