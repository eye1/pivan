import { readFileSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export type ShellNode = { type: string; text: string; named: boolean; children: ShellNode[] };
type RuntimeNode = {
  type: string;
  text: string;
  isNamed: boolean;
  isMissing: boolean;
  hasError: boolean;
  children: RuntimeNode[];
};
type RuntimeTree = { rootNode: RuntimeNode; delete(): void };
type ParserInstance = {
  setLanguage(language: unknown): void;
  parse(
    command: string,
    previous: null,
    options: { progressCallback(): boolean },
  ): RuntimeTree | null;
  delete(): void;
};
type Runtime = {
  Parser: {
    new (): ParserInstance;
    init(options: { locateFile(name: string): string }): Promise<void>;
  };
  Language: { load(path: string): Promise<unknown> };
};
const versions = { "web-tree-sitter": "0.27.1", "tree-sitter-bash": "0.25.1" };
const loaded = new Map<string, Promise<{ runtime: Runtime; language: unknown }>>();

async function load(root: string) {
  if (!isAbsolute(root)) throw new Error("parser root missing");
  let pending = loaded.get(root);
  if (!pending) {
    pending = (async () => {
      for (const [name, version] of Object.entries(versions)) {
        const manifest = readFileSync(join(root, name, "package.json"), "utf8");
        if (manifest.length > 65536 || JSON.parse(manifest).version !== version)
          throw new Error("parser version");
      }
      // Absolute asset paths only: never source-tree/global package resolution.
      const runtime: Runtime = await import(
        pathToFileURL(join(root, "web-tree-sitter/web-tree-sitter.js")).href
      );
      await runtime.Parser.init({ locateFile: (name) => join(root, "web-tree-sitter", name) });
      const language = await runtime.Language.load(
        join(root, "tree-sitter-bash/tree-sitter-bash.wasm"),
      );
      return { runtime, language };
    })();
    loaded.set(root, pending);
  }
  return pending;
}

export async function parseShell(
  command: string,
  root?: string,
): Promise<{ outcome: "parsed"; root: ShellNode } | { outcome: "unknown"; reasonCode: string }> {
  if (!command.trim()) return { outcome: "unknown", reasonCode: "empty-command" };
  if (Buffer.byteLength(command, "utf8") > 65536 || command.includes("\0"))
    return { outcome: "unknown", reasonCode: "input-limit" };
  if (!root) return { outcome: "unknown", reasonCode: "parser-unavailable" };
  let parser: ParserInstance | undefined;
  let tree: RuntimeTree | null = null;
  let limit = false;
  try {
    const { runtime, language } = await load(root);
    parser = new runtime.Parser();
    parser.setLanguage(language);
    const start = performance.now();
    tree = parser.parse(command, null, {
      progressCallback: () => {
        limit ||= performance.now() - start > 25;
        return limit;
      },
    });
    if (!tree || limit) return { outcome: "unknown", reasonCode: "parser-limit" };
    if (tree.rootNode.hasError) return { outcome: "unknown", reasonCode: "parse-error" };
    let count = 0;
    function copy(node: RuntimeNode, depth: number): ShellNode {
      if (++count > 4096 || depth > 64 || node.isMissing) throw new Error("tree limit");
      return {
        type: node.type,
        text: node.text,
        named: node.isNamed,
        children: node.children.map((child) => copy(child, depth + 1)),
      };
    }
    return { outcome: "parsed", root: copy(tree.rootNode, 0) };
  } catch {
    return { outcome: "unknown", reasonCode: tree ? "tree-limit" : "parser-unavailable" };
  } finally {
    tree?.delete();
    parser?.delete();
  }
}

export const UNRESOLVED_LITERAL = Symbol("unresolved-literal");
/** Static shell word decoding AFTER structural parsing. No evaluation/expansion. */
export function staticWord(
  node: ShellNode,
  literals: Record<string, string>,
): string | undefined | typeof UNRESOLVED_LITERAL {
  const types = new Set([
    "command_name",
    "word",
    "number",
    "string",
    "string_content",
    "raw_string",
    "concatenation",
    "expansion",
    "simple_expansion",
    "variable_name",
  ]);
  const allowed = (n: ShellNode): boolean =>
    !n.named || (types.has(n.type) && n.children.every(allowed));
  if (!allowed(node)) return undefined;
  const text = node.text;
  let quote = "";
  let result = "";
  let unresolved = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" && quote !== '"') {
      quote = quote === "'" ? "" : "'";
      continue;
    }
    if (c === '"' && quote !== "'") {
      quote = quote === '"' ? "" : '"';
      continue;
    }
    if (quote === "'") {
      result += c;
      continue;
    }
    if (c === "\\") {
      const next = text[++i];
      if (next === undefined) return undefined;
      if (next === "\n") continue;
      result += quote === '"' && !["$", "`", '"', "\\"].includes(next) ? `\\${next}` : next;
      continue;
    }
    if (c === "$") {
      const match = text
        .slice(i)
        .match(/^\$(?:\{([A-Za-z_][A-Za-z_0-9]*)\}|([A-Za-z_][A-Za-z_0-9]*))/);
      if (!match) return undefined;
      const value = literals[match[1] || match[2]];
      // Unquoted expansion can split/glob: deliberately do not model it.
      if (quote !== '"') return undefined;
      if (value === undefined) unresolved = true;
      else result += value;
      i += match[0].length - 1;
      continue;
    }
    if (c === "`" || (!quote && /[\s~*?{}[\]<>|&();]/.test(c))) return undefined;
    result += c;
  }
  return quote ? undefined : unresolved ? UNRESOLVED_LITERAL : result;
}
