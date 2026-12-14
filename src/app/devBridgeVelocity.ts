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
  if (command.completion) {
    const { chart: kind, bucket, value } = command.completion;
    if (
      (kind !== "type" && kind !== "area") ||
      !Number.isInteger(bucket) ||
      bucket < 0 ||
      !Number.isFinite(value)
    )
      return fail("Invalid completion chart coordinates");
    const target = document
      .querySelectorAll<HTMLElement>(".kanban-completion-echarts")
      .item(kind === "area" ? 1 : 0);
    if (!target) return fail("Completion chart not found");
    const { getInstanceByDom } = await import("echarts/core");
    const chart = getInstanceByDom(target);
    if (!chart) return fail("Completion chart is not initialized");
    const option = chart.getOption();
    const axes = option.xAxis as Array<{ data: unknown[] }>;
    if (bucket >= axes[0].data.length) return fail("Completion bucket outside visible period");
    const point = chart.convertToPixel({ gridIndex: 0 }, [bucket, value]) as number[];
    const rect = target.getBoundingClientRect();
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        clientX: rect.left + point[0],
        clientY: rect.top + point[1],
      }),
    );
    const series = option.series as Array<{ name: string; data: number[] }>;
    return {
      ok: true,
      point,
      text: target.innerText,
      segments: series.map(({ name, data }) => ({ name, count: data[bucket] })),
      xAxis: chart.getOption().xAxis,
      interaction: "synthetic mousemove",
    };
  }
  const container = document.querySelector<HTMLElement>(".kanban-velocity-echarts");
  if (!container) return fail("Open Kanban analytics before probing its chart");
  const bucketCount = document.querySelectorAll(".kanban-velocity-bucket-detail").length;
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
