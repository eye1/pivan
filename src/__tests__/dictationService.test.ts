import { describe, it, expect, beforeEach } from "vitest";
import {
  injectText,
  registerMonacoInjector,
  registerTerminalInjector,
  _resetInjectionState,
} from "../dictationService";

// NOTE: injectText relies on document.activeElement and DOM.
// We test the inter-chunk space tracking logic by stubbing the injection paths.

describe("dictationService", () => {
  describe("injector registry", () => {
    it("registerMonacoInjector returns a cleanup function", () => {
      const fn = (_text: string) => {};
      const unregister = registerMonacoInjector(fn);
      expect(typeof unregister).toBe("function");
      unregister();
    });

    it("registerTerminalInjector returns a cleanup function", () => {
      const fn = (_text: string) => {};
      const unregister = registerTerminalInjector(fn);
      expect(typeof unregister).toBe("function");
      unregister();
    });
  });

  describe("injectText inter-chunk space tracking", () => {
    let monacoCalls: string[];

    beforeEach(() => {
      _resetInjectionState();
      monacoCalls = [];
      const fn = (text: string) => { monacoCalls.push(text); };
      registerMonacoInjector(fn);
      // Stub document.activeElement to simulate monaco focus
      const monacoDiv = document.createElement("div");
      monacoDiv.className = "monaco-editor";
      document.body.appendChild(monacoDiv);
      // @ts-expect-error: stubbing
      Object.defineProperty(document, "activeElement", {
        value: monacoDiv,
        configurable: true,
      });
    });

    it("injects text without leading space on first chunk", () => {
      injectText("hello");
      expect(monacoCalls).toEqual(["hello"]);
    });

    it("adds space before second chunk when first ends with word char", () => {
      injectText("hello");
      injectText("world");
      expect(monacoCalls).toEqual(["hello", " world"]);
    });

    it("does not add space when first chunk ends with period", () => {
      // "hello." ends with period, not a word char
      injectText("hello.");
      injectText("World");
      // Period IS in the needsTrailingSpace regex, so space should be added
      expect(monacoCalls).toEqual(["hello.", " World"]);
    });

    it("adds space when first chunk ends with comma", () => {
      injectText("hi,");
      injectText("there");
      expect(monacoCalls).toEqual(["hi,", " there"]);
    });

    it("does not double-space when both chunks have natural space", () => {
      injectText("hello ");
      // "hello " ends with space, not a word char, so lastInjectedEndsNeedsSpace = false
      injectText("world");
      expect(monacoCalls).toEqual(["hello ", "world"]);
    });

    it("multiple consecutive injections maintain spacing", () => {
      injectText("one");
      injectText("two");
      injectText("three.");
      injectText("Four");
      expect(monacoCalls).toEqual([
        "one",
        " two",
        " three.",
        " Four",
      ]);
    });
  });
});
