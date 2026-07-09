declare module "*.mjs" {
  export const classifyMemoryTrend: (...args: unknown[]) => {
    classification: string;
    reason: string;
    [key: string]: unknown;
  };
  export const formatSampleTable: (...args: unknown[]) => string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const summarizeSample: (...args: unknown[]) => any;
}
