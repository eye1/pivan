import { describe, expect, it, vi } from "vitest";
import { copyDiagnosticText } from "../features/preferences/application/diagnosticExport";
import {
  decodePreference,
  decodeKanbanStayPreferences,
  encodePreference,
} from "../shared/diagnostics/preferenceCodec";

describe("preferences capability workflows", () => {
  it("keeps unavailable/failed clipboard and collection outcomes explicit", async () => {
    const text = vi.fn(async () => "safe diagnostic text");
    expect(await copyDiagnosticText(text, undefined)).toBe("failed");
    expect(text).not.toHaveBeenCalled();
    const write = vi.fn(async (_text: string) => {});
    expect(await copyDiagnosticText(text, write)).toBe("copied");
    expect(write).toHaveBeenCalledWith("safe diagnostic text");
    write.mockRejectedValue(new Error("denied"));
    expect(await copyDiagnosticText(text, write)).toBe("failed");
    write.mockClear();
    expect(
      await copyDiagnosticText(() => {
        throw new Error("snapshot unavailable");
      }, write),
    ).toBe("failed");
    expect(write).not.toHaveBeenCalled();
  });

  it("preserves permissive preference JSON, malformed defaults and workspace filtering", () => {
    expect(decodePreference(null, false)).toBe(false);
    expect(decodePreference("malformed", 310)).toBe(310);
    expect(decodePreference("null", true)).toBeNull();
    expect(decodePreference(encodePreference({ provider: "p", id: "m" }), null)).toEqual({
      provider: "p",
      id: "m",
    });
    expect(
      decodeKanbanStayPreferences('{"/ws":true,"/other":false,"":true,"/bad":"true"}'),
    ).toEqual({ "/ws": true, "/other": false });
    expect(decodeKanbanStayPreferences("[]")).toEqual({});
  });
});
