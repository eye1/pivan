import { AiTraceControl } from "./AiTraceControl";
export type ToolRouteStatus = "streaming" | "running" | "done" | "error";

export interface ToolRouteIndicatorModel {
  status: ToolRouteStatus;
  label: string;
  title: string;
  className: string;
}

function buildToolRouteIndicatorModel(status: ToolRouteStatus): ToolRouteIndicatorModel {
  switch (status) {
    case "streaming":
      return {
        status,
        label: "Tool route: streaming arguments",
        title: "Tool route is streaming arguments or live output.",
        className: "pi-tool-route-indicator pi-tool-route-streaming",
      };
    case "running":
      return {
        status,
        label: "Tool route: executing",
        title: "Tool route is executing and awaiting its terminal result.",
        className: "pi-tool-route-indicator pi-tool-route-running",
      };
    case "done":
      return {
        status,
        label: "Tool route: completed successfully",
        title: "Tool route completed with a successful result.",
        className: "pi-tool-route-indicator pi-tool-route-done",
      };
    case "error":
      return {
        status,
        label: "Tool route: completed with error",
        title: "Tool route completed with an error result.",
        className: "pi-tool-route-indicator pi-tool-route-error",
      };
  }
}

export function ToolRouteIndicator({
  status,
  onInspect,
}: {
  status: ToolRouteStatus;
  onInspect?: () => void;
}) {
  const model = buildToolRouteIndicatorModel(status);

  const content = (
    <>
      <span className="pi-tool-route-dot" aria-hidden="true" />
      <span className="pi-tool-route-text">{model.status}</span>
    </>
  );
  return onInspect ? (
    <AiTraceControl
      className={`pi-tool-route-slot ${model.className} pi-tool-route-inspect`}
      label={`${model.label}. Inspect tool call in AI Trace`}
      title={`${model.title} Inspect this tool call in AI Trace.`}
      onInspect={onInspect}
    >
      {content}
    </AiTraceControl>
  ) : (
    <span
      className={`pi-tool-route-slot ${model.className}`}
      aria-label={model.label}
      title={model.title}
    >
      {content}
    </span>
  );
}
