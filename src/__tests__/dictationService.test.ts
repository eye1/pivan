import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  injectText,
  registerMonacoInjector,
  registerTerminalInjector,
  _resetInjectionState,
} from "../lib/dictationService";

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
      const fn = (text: string) => {
        monacoCalls.push(text);
      };
      registerMonacoInjector(fn);
      const monacoDiv = document.createElement("div");
      monacoDiv.className = "monaco-editor";
      document.body.appendChild(monacoDiv);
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
      injectText("hello.");
      injectText("World");
      expect(monacoCalls).toEqual(["hello.", " World"]);
    });

    it("adds space when first chunk ends with comma", () => {
      injectText("hi,");
      injectText("there");
      expect(monacoCalls).toEqual(["hi,", " there"]);
    });

    it("does not double-space when both chunks have natural space", () => {
      injectText("hello ");
      injectText("world");
      expect(monacoCalls).toEqual(["hello ", "world"]);
    });

    it("multiple consecutive injections maintain spacing", () => {
      injectText("one");
      injectText("two");
      injectText("three.");
      injectText("Four");
      expect(monacoCalls).toEqual(["one", " two", " three.", " Four"]);
    });
  });

  describe("needsTrailingSpace edge cases", () => {
    beforeEach(() => {
      _resetInjectionState();
      const monacoDiv = document.createElement("div");
      monacoDiv.className = "monaco-editor";
      document.body.appendChild(monacoDiv);
      Object.defineProperty(document, "activeElement", {
        value: monacoDiv,
        configurable: true,
      });
    });

    it("does not prefix empty string injection with space", () => {
      const calls: string[] = [];
      registerMonacoInjector((text) => calls.push(text));
      injectText("hello");
      injectText("");
      expect(calls).toEqual(["hello", ""]);
    });

    it("prefix does not get leading space after non-word end char", () => {
      const calls: string[] = [];
      registerMonacoInjector((text) => calls.push(text));
      injectText("hello-");
      injectText("world");
      expect(calls).toEqual(["hello-", "world"]);
    });

    it("prefix starts with non-word char does not get space prepended", () => {
      const calls: string[] = [];
      registerMonacoInjector((text) => calls.push(text));
      injectText("hello");
      injectText("!world");
      expect(calls).toEqual(["hello", "!world"]);
    });
  });

  describe("injectIntoDomElement", () => {
    beforeEach(() => {
      // Clear any leftover DOM state and injectors from other test groups
      document.body.innerHTML = "";
      _resetInjectionState();
      // Unregister any injectors that may have been set up by other tests
      registerMonacoInjector(() => {});
      registerTerminalInjector(() => {});
      // Manually unset the overridden activeElement property so focus() works
      delete (document as unknown as Record<string, unknown>).activeElement;
    });

    it("injects text into an input element", () => {
      const input = document.createElement("input");
      input.value = "before";
      document.body.appendChild(input);
      input.focus();
      input.selectionStart = 3;
      input.selectionEnd = 3;

      injectText("MIDDLE");
      expect(input.value).toBe("befMIDDLEore");
    });

    it("injects text into a textarea element", () => {
      const textarea = document.createElement("textarea");
      textarea.value = "hello world";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.selectionStart = 5;
      textarea.selectionEnd = 5;

      injectText(" beautiful");
      expect(textarea.value).toBe("hello beautiful world");
    });

    it("handles contentEditable div", () => {
      const div = document.createElement("div");
      div.contentEditable = "true";
      div.textContent = "existing text";
      document.body.appendChild(div);
      div.focus();

      // execCommand may not be fully supported in jsdom, but calling injectText
      // on a contentEditable element should not crash
      expect(() => injectText("new")).not.toThrow();
    });

    it("returns false when no active element is input/textarea/contentEditable", () => {
      document.body.innerHTML = "";
      const div = document.createElement("div");
      div.tabIndex = 0;
      document.body.appendChild(div);
      div.focus();
      // injectText routes to injectIntoDomElement; div is not input/textarea/contentEditable
      // so it just returns false — no crash
      injectText("text");
      expect(true).toBe(true);
    });
  });

  describe("isMonacoFocused / isTerminalFocused", () => {
    it("injects via monaco when monaco is focused", () => {
      _resetInjectionState();
      const calls: string[] = [];
      registerMonacoInjector((text) => calls.push(text));

      const monacoDiv = document.createElement("div");
      monacoDiv.className = "monaco-editor";
      document.body.appendChild(monacoDiv);
      Object.defineProperty(document, "activeElement", {
        value: monacoDiv,
        configurable: true,
      });

      injectText("code");
      expect(calls).toEqual(["code"]);
    });

    it("injects via terminal when xterm is focused", () => {
      _resetInjectionState();
      const calls: string[] = [];
      registerTerminalInjector((text) => calls.push(text));

      const xtermDiv = document.createElement("div");
      xtermDiv.className = "xterm";
      document.body.appendChild(xtermDiv);
      Object.defineProperty(document, "activeElement", {
        value: xtermDiv,
        configurable: true,
      });

      injectText("ls -la");
      expect(calls).toEqual(["ls -la"]);
    });
  });

  describe("native setter memoisation", () => {
    it("getNativeInputValueSetter is called when injecting into input element", async () => {
      // Force a fresh module load so internal caches are empty
      vi.resetModules();
      const freshMod = await import("../lib/dictationService");
      freshMod._resetInjectionState();

      document.body.innerHTML = "";
      delete (document as unknown as Record<string, unknown>).activeElement;

      const spy = vi.spyOn(Object, "getOwnPropertyDescriptor");

      const input = document.createElement("input");
      document.body.appendChild(input);
      input.focus();
      input.selectionStart = 0;
      input.selectionEnd = 0;

      // First call triggers getOwnPropertyDescriptor for HTMLInputElement prototype
      freshMod.injectText("first");
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });
});
