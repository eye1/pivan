import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { SimpleDiff, DiffRenderer } from "../components/PiDiffRenderer";

describe("SimpleDiff", () => {
  it("renders diff lines with colour classes", () => {
    const text = "+ added line\n- removed line\n  context line\n  ...";
    const { container } = render(<SimpleDiff text={text} />);

    const lines = container.querySelectorAll(".pi-dl");
    expect(lines).toHaveLength(4);

    // + line gets pi-dl-add
    expect(lines[0].className).toContain("pi-dl-add");
    // - line gets pi-dl-del
    expect(lines[1].className).toContain("pi-dl-del");
    // context line gets pi-dl-ctx
    expect(lines[2].className).toContain("pi-dl-ctx");
    // "..." skip line gets pi-dl-skip
    expect(lines[3].className).toContain("pi-dl-skip");
  });
});

describe("DiffRenderer", () => {
  it("renders pi CLI format diffs", () => {
    const content = "+ 1 new line\n- 2 old line\n  3 context\n  ...";
    const { container } = render(<DiffRenderer content={content} />);

    const lines = container.querySelectorAll(".pi-dl");
    expect(lines).toHaveLength(4);
    expect(lines[0].className).toContain("pi-dl-add");
    expect(lines[1].className).toContain("pi-dl-del");
    expect(lines[2].className).toContain("pi-dl-ctx");
    expect(lines[3].className).toContain("pi-dl-skip");
  });

  it("renders unified diff format", () => {
    const content =
      "@@ -1,3 +1,4 @@\n context\n+ added line\n- removed line\n--- a/file\n+++ b/file";
    const { container } = render(<DiffRenderer content={content} />);

    const lines = container.querySelectorAll(".pi-dl");
    expect(lines).toHaveLength(6);
    expect(lines[0].className).toContain("pi-dl-hunk");
    expect(lines[2].className).toContain("pi-dl-add");
    expect(lines[3].className).toContain("pi-dl-del");
    expect(lines[4].className).toContain("pi-dl-header");
  });
});
