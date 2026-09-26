import type { RefObject } from "react";
import type { OpenTab } from "../editorTabs";
import type {
  ParsedChecklistDocument,
  ParsedChecklistItem,
  ParsedChecklistSection,
} from "../taskArtifacts";
import type { TaskSummary } from "../../types";
import {
  checklistProgress,
  isChecklistItemComplete,
  isPhaseHeading,
  isSectionBodyComplete,
  normalizeChecklistHeading,
  parsePhaseDisplay,
  prioritizeIncompleteItems,
  sortPhaseHeadingSections,
  summarizeChecklistItems,
} from "../documents/checklist-parser";
import { MarkdownContent, TaskProgressBar, TaskStatusBadge } from "../../sharedComponents";

// TaskStatusCockpitMeta

export function TaskStatusCockpitMeta({ task }: { task: TaskSummary }) {
  const progressLabel = `${task.progressPercent ?? 0}%`;
  return (
    <div className="task-status-cockpit-meta">
      <TaskStatusBadge task={task} />
      <TaskProgressBar task={task} progressText={progressLabel} />
      <span className="tree-meta">{progressLabel}</span>
    </div>
  );
}

// ChecklistSummaryBadge

function ChecklistSummaryBadge({ items }: { items: ParsedChecklistItem[] }) {
  const summary = summarizeChecklistItems(items);
  if (summary.total === 0) return <span className="checklist-summary-badge">Narrative</span>;
  return (
    <span className="checklist-summary-badge">
      {summary.checked}/{summary.total} done
    </span>
  );
}

// ChecklistItemTree

function ChecklistItemTree({
  items,
  compact = false,
  prioritizeIncomplete = false,
}: {
  items: ParsedChecklistItem[];
  compact?: boolean;
  prioritizeIncomplete?: boolean;
}) {
  const renderedItems = prioritizeIncomplete ? prioritizeIncompleteItems(items) : items;
  return (
    <ul className={compact ? "checklist-item-tree compact" : "checklist-item-tree"}>
      {renderedItems.map((item, index) => {
        const toneClass = item.cancelled
          ? "neutral"
          : item.checked === true
            ? "done"
            : item.checked === false
              ? "todo"
              : "neutral";
        const marker =
          item.kind === "group"
            ? "▸"
            : item.cancelled
              ? "−"
              : item.checked === true
                ? "✓"
                : item.checked === false
                  ? "•"
                  : "—";
        return (
          <li
            key={`${item.text}-${index}`}
            className={item.checked === true ? "checklist-item done" : "checklist-item"}
          >
            <div className="checklist-item-row">
              <span
                className={`checklist-check ${toneClass}`}
                aria-label={item.cancelled ? "Cancelled" : undefined}
              >
                {marker}
              </span>
              <span className="checklist-item-text">{item.text}</span>
            </div>
            {item.children.length > 0 ? (
              <ChecklistItemTree
                items={item.children}
                compact={compact}
                prioritizeIncomplete={prioritizeIncomplete}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// ChecklistPhaseCard

function ChecklistPhaseCard({ item, index }: { item: ParsedChecklistItem; index: number }) {
  const isDone = isChecklistItemComplete(item);
  const phaseDisplay = parsePhaseDisplay(item.text);
  const phaseLabel =
    phaseDisplay.label ??
    (item.sourceIndex !== undefined ? String(item.sourceIndex + 1) : String(index + 1));
  return (
    <div className={isDone ? "phase-card done" : "phase-card"}>
      <div className="phase-card-header">
        <div>
          <div className="phase-index">Phase {phaseLabel}</div>
          <div className="phase-title">{phaseDisplay.title}</div>
        </div>
        <div className="phase-progress-meta">
          <ChecklistSummaryBadge items={item.children.length > 0 ? item.children : [item]} />
        </div>
      </div>
      {item.children.length > 0 ? (
        <ChecklistItemTree items={item.children} prioritizeIncomplete />
      ) : null}
    </div>
  );
}

// ChecklistStructuredPane

export function ChecklistStructuredPane({
  tab,
  document,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
  mode = "natural",
  scrollRef,
}: {
  tab: OpenTab;
  document: ParsedChecklistDocument;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (href: string | undefined) => void;
  mode?: "natural" | "cockpit";
  scrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const introSection = document.intro.trim() ? (
    <section key="__intro" className="checklist-panel checklist-markdown-panel">
      <div className="checklist-panel-title">Overview</div>
      <MarkdownContent tab={tab} content={document.intro} onOpenMarkdownLink={onOpenMarkdownLink} />
    </section>
  ) : null;

  const isStructuredSection = (section: ParsedChecklistSection) => {
    const h = normalizeChecklistHeading(section.heading);
    return (
      h.includes("what's left") || h.includes("whats left") || h === "phases" || h === "outputs"
    );
  };

  const renderSection = (section: ParsedChecklistSection) => {
    const h = normalizeChecklistHeading(section.heading);

    if (h.includes("what's left") || h.includes("whats left")) {
      return (
        <section
          key={section.heading}
          className="checklist-panel checklist-resume-panel collapsible-resume-panel"
        >
          <button type="button" className="checklist-collapse-toggle" onClick={onToggleWhatsLeft}>
            <span className="checklist-collapse-toggle-main">
              <span className="checklist-panel-eyebrow">Resume</span>
              <span className="checklist-panel-title">What&apos;s left</span>
            </span>
            <span className="checklist-collapse-toggle-meta">
              <ChecklistSummaryBadge items={document.whatsLeft} />
              <span className="checklist-collapse-chevron" aria-hidden="true">
                {isWhatsLeftExpanded ? "▾" : "▸"}
              </span>
            </span>
          </button>
          {isWhatsLeftExpanded ? (
            document.whatsLeft.length > 0 ? (
              <ChecklistItemTree items={document.whatsLeft} prioritizeIncomplete />
            ) : (
              <span className="muted-note" style={{ padding: "4px 0", display: "block" }}>
                No items — see prose above.
              </span>
            )
          ) : null}
        </section>
      );
    }

    if (h === "phases" && document.phases.length > 0) {
      return (
        <section key={section.heading} className="checklist-panel">
          <div className="checklist-panel-header">
            <div>
              <div className="checklist-panel-eyebrow">Execution</div>
              <div className="checklist-panel-title">Phases</div>
            </div>
            <ChecklistSummaryBadge items={document.phases} />
          </div>
          <div className="phase-list">
            {prioritizeIncompleteItems(document.phases).map((phase, index) => (
              <ChecklistPhaseCard key={`${phase.text}-${index}`} item={phase} index={index} />
            ))}
          </div>
        </section>
      );
    }

    if (h === "outputs" && document.outputs.length > 0) {
      return (
        <section key={section.heading} className="checklist-panel">
          <div className="checklist-panel-header">
            <div>
              <div className="checklist-panel-eyebrow">Deliverables</div>
              <div className="checklist-panel-title">Outputs</div>
            </div>
            <ChecklistSummaryBadge items={document.outputs} />
          </div>
          <ChecklistItemTree items={document.outputs} compact prioritizeIncomplete />
        </section>
      );
    }

    // Individual ## Phase N headings (e.g. T006 table-based format)
    if (isPhaseHeading(section.heading)) {
      const isDone = isSectionBodyComplete(section.body);
      const phaseDisplay = parsePhaseDisplay(section.heading);
      const phaseLabel = phaseDisplay.label ?? section.heading;
      return (
        <div key={section.heading} className={isDone ? "phase-card done" : "phase-card"}>
          <div className="phase-card-header">
            <div>
              <div className="phase-index">Phase {phaseLabel}</div>
              <div className="phase-title">{phaseDisplay.title}</div>
            </div>
            <span className="checklist-summary-badge">{isDone ? "Done" : "Active"}</span>
          </div>
          {section.body.trim() ? (
            <MarkdownContent
              tab={tab}
              content={section.body}
              onOpenMarkdownLink={onOpenMarkdownLink}
            />
          ) : null}
        </div>
      );
    }

    return (
      <section key={section.heading} className="checklist-panel checklist-markdown-panel">
        <div className="checklist-panel-title">{section.heading}</div>
        <MarkdownContent
          tab={tab}
          content={
            section.heading.startsWith("Status:")
              ? `${section.body.replace(/^\*\*Progress:\*\*[^\n]*(?:\n|$)/gm, "")}\n\nDerived progress: ${checklistProgress(document).percent}%`
              : section.body
          }
          onOpenMarkdownLink={onOpenMarkdownLink}
        />
      </section>
    );
  };

  const mainSections =
    mode === "cockpit"
      ? (() => {
          const firstStructuredIdx = document.sections.findIndex(isStructuredSection);
          if (firstStructuredIdx === -1) return [];
          return sortPhaseHeadingSections(
            document.sections.slice(firstStructuredIdx).filter((s) => {
              if (!isStructuredSection(s) && !isPhaseHeading(s.heading)) return false;
              // In cockpit mode, exclude Outputs/Deliverables — only show
              // What's Left (resume) + Phases (execution progress).
              const h = normalizeChecklistHeading(s.heading);
              return h !== "outputs";
            }),
          );
        })()
      : document.sections.filter((s) => {
          // In natural mode, skip empty Goal/Notes/Dependencies sections
          const h = normalizeChecklistHeading(s.heading);
          if (h === "goal" || h === "notes" || h === "dependencies") {
            return s.body.trim().length > 0;
          }
          return true;
        });

  return (
    <div className="markdown-preview checklist-structured-preview" ref={scrollRef}>
      {mode === "natural" ? introSection : null}
      {mainSections.map(renderSection)}
    </div>
  );
}
