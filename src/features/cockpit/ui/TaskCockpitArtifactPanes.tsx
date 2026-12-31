import { parseChecklistDocument } from "../../../shared/documents/checklist-parser";
import { parseTraceDocument } from "../../../shared/documents/trace-parser";
import { EmptyState, MarkdownContent } from "../../../sharedComponents";
import type { OpenTab } from "../../../shared/editorTabs";
import type { TaskSummary } from "../../../types";
import { ChecklistStructuredPane } from "../../../shared/ui/StructuredChecklistPane";
import { TracePreviewPane } from "../../../shared/ui/StructuredTracePane";
import { countUnprocessedFrictionEntries, parseFrictionDocument } from "../domain/friction-parser";

export type MarkdownLinkHandler = (tabPath: string, href: string | undefined) => void;

export function MarkdownArtifactPreview({
  tab,
  content,
  className,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  content: string;
  className?: string;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  return (
    <div className={className ? `markdown-preview ${className}` : "markdown-preview"}>
      <MarkdownContent
        tab={tab}
        content={content}
        onOpenMarkdownLink={(href) => onOpenMarkdownLink(tab.path, href)}
      />
    </div>
  );
}

export function TaskCockpitChecklistTab({
  task,
  tab,
  content,
  onOpenMarkdownLink,
}: {
  task: TaskSummary | null;
  tab: OpenTab | null;
  content: string | null;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  const structuredChecklist = tab ? parseChecklistDocument(content ?? "") : null;

  if (!task || !tab || !structuredChecklist) {
    return (
      <EmptyState
        title="No checklist"
        body="Select or activate a task in the live AI session to populate the cockpit checklist."
      />
    );
  }
  if (structuredChecklist.hasStructuredSurface) {
    return (
      <ChecklistStructuredPane
        tab={tab}
        document={structuredChecklist}
        onOpenMarkdownLink={(href) => onOpenMarkdownLink(tab.path, href)}
        mode="cockpit"
      />
    );
  }
  return (
    <MarkdownArtifactPreview
      tab={tab}
      content={content ?? ""}
      onOpenMarkdownLink={onOpenMarkdownLink}
    />
  );
}

export function TaskCockpitTraceTab({
  task,
  tab,
  content,
  onOpenMarkdownLink,
}: {
  task: TaskSummary | null;
  tab: OpenTab | null;
  content: string | null;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  const structuredTrace = content ? parseTraceDocument(content) : null;

  if (!task) {
    return (
      <EmptyState
        title="No trace"
        body="Trace history appears here once the live session is working on a task."
      />
    );
  }
  if (tab && structuredTrace?.hasStructuredSurface) {
    return (
      <TracePreviewPane
        tab={tab}
        document={structuredTrace}
        className="task-cockpit-entry-preview"
        showEntryLabels={false}
        onOpenMarkdownLink={(href) => onOpenMarkdownLink(tab.path, href)}
      />
    );
  }
  if (tab) {
    return (
      <MarkdownArtifactPreview
        tab={tab}
        content={content ?? ""}
        className="task-cockpit-entry-preview"
        onOpenMarkdownLink={onOpenMarkdownLink}
      />
    );
  }
  return (
    <EmptyState title="Trace unavailable" body="This task has no readable trace artifact yet." />
  );
}

export function TaskCockpitDecisionsTab({
  tab,
  content,
  onOpenMarkdownLink,
}: {
  tab: OpenTab | null;
  content: string | null;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  const log = content ? parseTraceDocument(content) : null;

  if (!tab || !log?.hasStructuredSurface) {
    return (
      <EmptyState
        title="No decisions yet"
        body="Decisions made outside a task appear here, including what you turned down or corrected."
      />
    );
  }
  return (
    <TracePreviewPane
      tab={tab}
      document={log}
      className="task-cockpit-entry-preview"
      overviewLabel="Decisions"
      showEntryLabels={false}
      onOpenMarkdownLink={(href) => onOpenMarkdownLink(tab.path, href)}
    />
  );
}

export function TaskCockpitFrictionTab({
  task,
  tab,
  content,
  onOpenMarkdownLink,
}: {
  task: TaskSummary | null;
  tab: OpenTab | null;
  content: string | null;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  if (!task) {
    return (
      <EmptyState
        title="No friction"
        body="Friction findings appear here once the live session is associated with a task."
      />
    );
  }
  if (!tab || content === null) {
    return (
      <EmptyState
        title="No friction findings"
        body="This task version has no readable friction.md artifact yet. The task-state sweep creates it only when findings are recorded."
      />
    );
  }
  const friction = parseFrictionDocument(content);
  if (friction.entries.length > 0) {
    return (
      <TracePreviewPane
        tab={tab}
        document={{
          intro: "",
          entries: friction.entries.map((entry, sourceIndex) => ({
            heading: entry.heading.slice("### ".length),
            body: entry.body,
            sourceIndex,
          })),
          hasStructuredSurface: true,
        }}
        className="task-cockpit-friction-preview task-cockpit-entry-preview"
        overviewLabel="Friction"
        extraOverviewCount={{
          label: "Unprocessed",
          value: countUnprocessedFrictionEntries(friction.entries),
        }}
        entryLabel={(entry) =>
          friction.entries[entry.sourceIndex].processed ? "Processed" : "Unprocessed"
        }
        onOpenMarkdownLink={(href) => onOpenMarkdownLink(tab.path, href)}
      />
    );
  }
  return (
    <MarkdownArtifactPreview
      tab={tab}
      content={content}
      className="task-cockpit-friction-preview task-cockpit-entry-preview"
      onOpenMarkdownLink={onOpenMarkdownLink}
    />
  );
}

export function TaskCockpitPlanTab({
  task,
  tab,
  content,
  onOpenMarkdownLink,
}: {
  task: TaskSummary | null;
  tab: OpenTab | null;
  content: string | null;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  if (!task) {
    return (
      <EmptyState
        title="No plan"
        body="The task plan appears here once the live session is associated with a task."
      />
    );
  }
  if (!tab) {
    return (
      <EmptyState title="Plan unavailable" body="This task has no readable plan artifact yet." />
    );
  }
  return (
    <MarkdownArtifactPreview
      tab={tab}
      content={content ?? ""}
      className="task-cockpit-plan-preview"
      onOpenMarkdownLink={onOpenMarkdownLink}
    />
  );
}

export function TaskCockpitTechSpecTab({
  task,
  tab,
  content,
  onOpenMarkdownLink,
}: {
  task: TaskSummary | null;
  tab: OpenTab | null;
  content: string | null;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  if (!task || !tab || content === null) {
    return (
      <EmptyState
        title="Tech spec unavailable"
        body="This task has no readable tech-spec.md artifact yet."
      />
    );
  }
  return (
    <MarkdownArtifactPreview
      tab={tab}
      content={content}
      className="task-cockpit-tech-spec-preview"
      onOpenMarkdownLink={onOpenMarkdownLink}
    />
  );
}
