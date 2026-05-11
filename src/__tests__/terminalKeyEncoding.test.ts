import { describe, expect, it } from "vitest";
import { encodeModifiedEnterSequence } from "../lib/terminalKeyEncoding";

describe("encodeModifiedEnterSequence", () => {
  it("returns null for plain Enter", () => {
    expect(
      encodeModifiedEnterSequence({
        key: "Enter",
        code: "Enter",
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBeNull();
  });

  it("encodes Shift+Enter in CSI-u format", () => {
    expect(
      encodeModifiedEnterSequence({
        key: "Enter",
        code: "Enter",
        shiftKey: true,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBe("\u001b[13;2u");
  });

  it("encodes Ctrl+Enter in CSI-u format", () => {
    expect(
      encodeModifiedEnterSequence({
        key: "Enter",
        code: "Enter",
        shiftKey: false,
        altKey: false,
        ctrlKey: true,
        metaKey: false,
      }),
    ).toBe("\u001b[13;5u");
  });

  it("encodes Alt+Enter in CSI-u format", () => {
    expect(
      encodeModifiedEnterSequence({
        key: "Enter",
        code: "Enter",
        shiftKey: false,
        altKey: true,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBe("\u001b[13;3u");
  });

  it("encodes combined modifiers", () => {
    expect(
      encodeModifiedEnterSequence({
        key: "Enter",
        code: "Enter",
        shiftKey: true,
        altKey: false,
        ctrlKey: true,
        metaKey: false,
      }),
    ).toBe("\u001b[13;6u");
  });

  it("ignores non-Enter keys", () => {
    expect(
      encodeModifiedEnterSequence({
        key: "a",
        code: "KeyA",
        shiftKey: true,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBeNull();
  });
});
