import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { getAboutInfo } from "../services/about";

export async function probeVelocityChart(
  command: Extract<DevBridgeCommand, { type: "kanban-velocity-smoke" }>,
): Promise<DevBridgeResult> {
  const fail = (error: string): DevBridgeResult => ({ ok: false, error });
  if (!import.meta.env.DEV) return fail("Velocity smoke is development-only");
  const about = await getAboutInfo();
  if (
    !command.expectedInstance ||
    about.devInstanceId !== command.expectedInstance ||
    about.buildMode !== "development"
  )
    return fail("Velocity smoke instance mismatch");
  const name = command.chart === "cost" ? "cost" : "velocity";
  const container = document.querySelector<HTMLElement>(`.kanban-${name}-echarts`);
  if (!container) return fail("Open Kanban analytics before probing its chart");
  const bucketCount = document.querySelectorAll(`.kanban-${name}-bucket-detail`).length;
  const validIndex = (value: number) =>
    Number.isInteger(value) && value >= 0 && value < bucketCount;
  const { zoom, tooltipIndex } = command;
  if (
    zoom &&
    (!validIndex(zoom.startValue) || !validIndex(zoom.endValue) || zoom.startValue > zoom.endValue)
  )
    return fail("Velocity zoom must use ordered visible bucket indices");
  if (tooltipIndex !== undefined && !validIndex(tooltipIndex))
    return fail("Velocity tooltip index is outside the visible period");
  const { getInstanceByDom } = await import("echarts/core");
  const chart = getInstanceByDom(container);
  if (!chart) return fail("Velocity chart is not initialized");
  if (zoom) chart.dispatchAction({ type: "dataZoom", ...zoom });
  if (tooltipIndex !== undefined)
    chart.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: tooltipIndex });
  const option = chart.getOption();
  return {
    ok: true,
    interaction: "programmatic ECharts actions; not trusted pointer input",
    mode: container.dataset.velocityMode,
    periodOffset: container.dataset.periodOffset,
    dataZoom: option.dataZoom,
    series: option.series,
    xAxis: option.xAxis,
  };
}
