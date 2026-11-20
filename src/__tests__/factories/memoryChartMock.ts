import { vi } from "vitest";

type ChartOption = {
  series?: Array<{
    data?: [number, number][];
    markPoint?: { data?: Array<{ coord: [number, number] }> };
    markLine?: { data?: Array<{ xAxis: number }> };
  }>;
};

/** Stand-in for `echarts/core` so tests can assert the option the Memory chart receives. */
const instances: Array<{
  setOption: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  getOption: ReturnType<typeof vi.fn>;
  dispatchAction: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}> = [];

export const echartsCoreMock = {
  use: vi.fn(),
  init: vi.fn(() => {
    const chart = {
      setOption: vi.fn(),
      resize: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      getOption: vi.fn(),
      dispatchAction: vi.fn(),
      dispose: vi.fn(),
    };
    instances.push(chart);
    return chart;
  }),
};

export function resetMemoryChartMock() {
  instances.length = 0;
  echartsCoreMock.init.mockClear();
}

export const chartInstances = () => instances;
export const liveChartCount = () =>
  instances.filter((chart) => chart.dispose.mock.calls.length === 0).length;
export const setOptionCalls = () =>
  instances.reduce((sum, chart) => sum + chart.setOption.mock.calls.length, 0);

/** The most recent option given to the newest chart instance, or null before any draw. */
export function lastChartOption(): ChartOption | null {
  const chart = instances[instances.length - 1];
  const calls = chart?.setOption.mock.calls ?? [];
  return calls.length ? (calls[calls.length - 1][0] as ChartOption) : null;
}

/** `[ms, MB]` points of the drawn line; empty when the chart shows no series. */
export const chartPoints = () => lastChartOption()?.series?.[0]?.data ?? [];
/** Latest-point marker coordinate, if drawn. */
export const chartLatest = () => lastChartOption()?.series?.[2]?.markPoint?.data?.[0]?.coord;
export const chartReloadLines = () => lastChartOption()?.series?.[2]?.markLine?.data ?? [];
