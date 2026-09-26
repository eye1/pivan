import { describe, expect, it } from "vitest";
import fixtures from "../../tooling/fixtures/checklist-progress.json";
import {
  checklistProgress,
  parseChecklistDocument,
  isSectionBodyComplete,
} from "../shared/documents/checklist-parser";

describe("cross-language checklist progress contract", () => {
  it.each(fixtures)("$name", ({ content, checked, total, percent }) => {
    expect(checklistProgress(parseChecklistDocument(content))).toEqual({ checked, total, percent });
  });
  it("cancelled parents do not complete pending descendants", () => {
    expect(isSectionBodyComplete("- [-] Parent\n  - [ ] Child")).toBe(false);
    expect(isSectionBodyComplete("- [-] Removed")).toBe(true);
    expect(isSectionBodyComplete("- [x] Parent\n  - [-] Removed")).toBe(true);
  });
});
