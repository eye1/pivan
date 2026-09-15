import React from "react";
import { pendingToolElapsedSeconds } from "../lib/pendingToolElapsed";

export type ToolRouteStatus = "streaming" | "running" | "done" | "error" | "stale";

const STALE_TOOL_ROUTE_THRESHOLD_SECONDS = 60;

export interface ToolRouteIndicatorModel {
  status: ToolRouteStatus;
  label: string;
  title: string;
  className: string;
  elapsedSeconds?: number;
}

function buildToolRouteIndicatorModel(
  status: ToolRouteStatus,
  elapsedSeconds?: number,
): ToolRouteIndicatorModel {
  const elapsedSuffix = typeof elapsedSeconds === "number" ? ` · ${elapsedSeconds}s elapsed` : "";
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
        title: `Tool route is executing and awaiting its terminal result${elapsedSuffix}.`,
        className: "pi-tool-route-indicator pi-tool-route-running",
        elapsedSeconds,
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
    case "stale":
      return {
        status,
        label: "Tool route: missing terminal result",
        title: `Tool route is still pending beyond ${STALE_TOOL_ROUTE_THRESHOLD_SECONDS}s; terminal result may be missing${elapsedSuffix}.`,
        className: "pi-tool-route-indicator pi-tool-route-stale",
        elapsedSeconds,
      };
  }
}

export function ToolRouteIndicator({
  status,
  startedAt,
  onInspect,
}: {
  status: ToolRouteStatus;
  startedAt?: number;
  onInspect?: () => void;
}) {
  const shouldTrackElapsed = status === "running" && typeof startedAt === "number";
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (!shouldTrackElapsed) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [shouldTrackElapsed, startedAt]);

  const elapsedSeconds = shouldTrackElapsed ? pendingToolElapsedSeconds(startedAt, now) : undefined;
  const derivedStatus =
    status === "running" &&
    typeof elapsedSeconds === "number" &&
    elapsedSeconds >= STALE_TOOL_ROUTE_THRESHOLD_SECONDS
      ? "stale"
      : status;
  const model = buildToolRouteIndicatorModel(derivedStatus, elapsedSeconds);

  const content = (
    <>
      <span className="pi-tool-route-dot" aria-hidden="true" />
      <span className="pi-tool-route-text">{model.status}</span>
    </>
  );
  return onInspect ? (
    <button
      type="button"
      className={`pi-tool-route-slot ${model.className} pi-tool-route-inspect`}
      aria-label={`${model.label}. Inspect tool call in AI Trace`}
      title={`${model.title} Inspect this tool call in AI Trace.`}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onInspect();
      }}
    >
      {content}
    </button>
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
