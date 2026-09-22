import { type RefObject, useMemo, useRef } from "react";
import type { OpenTab } from "../types";
import {
  isChecklistPath,
  isTracePath,
  parseChecklistDocument,
  parseTraceDocument,
} from "../parsers/index";
import { ChecklistStructuredPane } from "../features/cockpit/ui/StructuredChecklistPane";
import { TracePreviewPane } from "../features/cockpit/ui/StructuredTracePane";
import { MarkdownContent } from "../sharedComponents";
import { MarkdownSearchBar } from "./MarkdownSearchBar";

// MarkdownPreviewPane — used by EditorArea for normal .md file preview

export function MarkdownPreviewPane({
  tab,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
  scrollRef,
}: {
  tab: OpenTab;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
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

  const localRef = useRef<HTMLDivElement | null>(null);
  const containerRef = scrollRef ?? localRef;

  if (structuredChecklist?.hasStructuredSurface) {
    return (
      <ChecklistStructuredPane
        tab={tab}
        document={structuredChecklist}
        isWhatsLeftExpanded={isWhatsLeftExpanded}
        onToggleWhatsLeft={onToggleWhatsLeft}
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
        <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />
      </div>
    </div>
  );
}
