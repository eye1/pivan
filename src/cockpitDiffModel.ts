// ---------------------------------------------------------------------------
// Cockpit diff model key + path helpers
//
// Extracted from CockpitDiffPane.tsx so that file can export only React
// components (enabling Fast Refresh and preventing full-page reloads that
// kill terminal sessions).
// ---------------------------------------------------------------------------

export function cockpitDiffKey(turnId: string, editIdx: number | "total", path: string): string {
  return `${turnId}:${String(editIdx)}:${path}`;
}

export function cockpitDiffModelPaths(turnId: string, editIdx: number | "total", path: string) {
  const segment = `${turnId}/${String(editIdx)}/${path}`;
  return {
    originalModelPath: `cockpit-original://${segment}`,
    modifiedModelPath: `cockpit-modified://${segment}`,
  };
}
