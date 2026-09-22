import type { CockpitTurn, CockpitTurnFile, EditRecord } from "../../shared/cockpitFacts";

export function makeEditRecord(ts = 1000, before = "old", after = "new"): EditRecord {
  return { ts, before, after };
}

export function makeTurnFile(path: string, editCount = 1): CockpitTurnFile {
  return {
    path,
    firstEditTs: 1000,
    lastEditTs: 1000 + (editCount - 1) * 100,
    edits: Array.from({ length: editCount }, (_, i) =>
      makeEditRecord(1000 + i * 100, `before ${i}`, `after ${i}`),
    ),
  };
}

export function makeCockpitTurn(overrides: Partial<CockpitTurn> = {}): CockpitTurn {
  return {
    turnId: "turn-1",
    cockpitSessionId: 42,
    startedTs: 1000,
    endedTs: 2000,
    status: "complete",
    promptPreview: null,
    files: {},
    ...overrides,
  };
}

/**
 * Convenience: makeCockpitTurn with files pre-populated from path strings.
 * Each file gets 1 edit by default.
 */
export function makeTurnWithFiles(fileNames: string[]): CockpitTurn {
  const files: Record<string, CockpitTurnFile> = {};
  fileNames.forEach((name) => {
    files[name] = makeTurnFile(name, 1);
  });
  return makeCockpitTurn({ files });
}
