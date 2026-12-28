import type { ECharts } from "echarts/core";
import type { KanbanVelocityMode } from "./kanbanVelocity";

export type ChartZoomRange = {
  mode: KanbanVelocityMode;
  periodOffset: number;
  startValue: number;
  endValue: number;
};

export function readChartZoomRange(
  chart: ECharts,
  state: { mode: KanbanVelocityMode; periodOffset: number; bucketCount: number },
): ChartZoomRange | null {
  if (state.bucketCount <= 0) return null;
  const option = chart.getOption() as { dataZoom?: unknown };
  const zooms = Array.isArray(option.dataZoom) ? option.dataZoom : [option.dataZoom];
  for (const zoom of zooms) {
    const candidate = zoom as { startValue?: unknown; endValue?: unknown } | undefined;
    const startValue = Number(candidate?.startValue);
    const endValue = Number(candidate?.endValue);
    if (Number.isFinite(startValue) && Number.isFinite(endValue)) {
      return { mode: state.mode, periodOffset: state.periodOffset, startValue, endValue };
    }
  }
  return null;
}

export function clampChartZoomRange(
  range: ChartZoomRange | null,
  mode: KanbanVelocityMode,
  periodOffset: number,
  bucketCount: number,
): { startValue: number; endValue: number } | null {
  if (!range || range.mode !== mode || range.periodOffset !== periodOffset || bucketCount <= 0)
    return null;

  const maxIndex = bucketCount - 1;
  const rawStart = Math.round(Math.min(range.startValue, range.endValue));
  const rawEnd = Math.round(Math.max(range.startValue, range.endValue));
  const width = Math.max(0, rawEnd - rawStart);
  let startValue = Math.min(Math.max(rawStart, 0), maxIndex);
  let endValue = Math.min(Math.max(rawEnd, 0), maxIndex);

  if (rawEnd > maxIndex) {
    endValue = maxIndex;
    startValue = Math.max(0, endValue - width);
  } else if (rawStart < 0) {
    startValue = 0;
    endValue = Math.min(maxIndex, startValue + width);
  }

  return { startValue, endValue };
}
