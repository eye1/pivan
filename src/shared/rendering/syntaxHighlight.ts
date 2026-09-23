export type SyntaxTokenKind =
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "literal"
  | "property"
  | "tag"
  | "punctuation";

export const SYNTAX_TOKEN_CLASS_BY_KIND: Record<SyntaxTokenKind, string> = {
  comment: "syntax-token syntax-token-comment",
  string: "syntax-token syntax-token-string",
  number: "syntax-token syntax-token-number",
  keyword: "syntax-token syntax-token-keyword",
  literal: "syntax-token syntax-token-literal",
  property: "syntax-token syntax-token-property",
  tag: "syntax-token syntax-token-tag",
  punctuation: "syntax-token syntax-token-punctuation",
};

export type SyntaxToken = {
  text: string;
  kind?: SyntaxTokenKind;
};

type Pattern = {
  kind: SyntaxTokenKind;
  regex: RegExp;
};

const PLAIN_LANGUAGES = new Set(["", "text", "plaintext", "diff"]);

const LANGUAGE_ALIASES: Record<string, string> = {
  bash: "shell",
  cjs: "javascript",
  htm: "html",
  jsx: "javascript",
  jsonc: "json",
  kts: "kotlin",
  mjs: "javascript",
  scss: "css",
  ts: "typescript",
  tsx: "typescript",
  yml: "yaml",
};

const KEYWORDS: Record<string, string[]> = {
  c: [
    "break",
    "case",
    "const",
    "continue",
    "default",
    "do",
    "else",
    "enum",
    "for",
    "if",
    "return",
    "sizeof",
    "static",
    "struct",
    "switch",
    "typedef",
    "void",
    "while",
  ],
  cpp: [
    "auto",
    "break",
    "case",
    "class",
    "const",
    "constexpr",
    "continue",
    "default",
    "else",
    "enum",
    "for",
    "if",
    "namespace",
    "private",
    "protected",
    "public",
    "return",
    "static",
    "struct",
    "switch",
    "template",
    "typename",
    "using",
    "void",
    "while",
  ],
  css: [
    "align-items",
    "background",
    "border",
    "color",
    "display",
    "flex",
    "font",
    "grid",
    "height",
    "justify-content",
    "margin",
    "padding",
    "position",
    "width",
  ],
  go: [
    "break",
    "case",
    "chan",
    "const",
    "continue",
    "default",
    "defer",
    "else",
    "fallthrough",
    "for",
    "func",
    "go",
    "if",
    "import",
    "interface",
    "map",
    "package",
    "range",
    "return",
    "select",
    "struct",
    "switch",
    "type",
    "var",
  ],
  java: [
    "abstract",
    "break",
    "case",
    "class",
    "const",
    "continue",
    "default",
    "else",
    "enum",
    "extends",
    "final",
    "for",
    "if",
    "implements",
    "import",
    "interface",
    "new",
    "package",
    "private",
    "protected",
    "public",
    "return",
    "static",
    "switch",
    "this",
    "throw",
    "throws",
    "try",
    "void",
    "while",
  ],
  javascript: [
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "default",
    "else",
    "export",
    "extends",
    "finally",
    "for",
    "from",
    "function",
    "if",
    "import",
    "let",
    "new",
    "return",
    "switch",
    "this",
    "throw",
    "try",
    "typeof",
    "var",
    "while",
    "yield",
  ],
  json: ["true", "false", "null"],
  kotlin: [
    "break",
    "class",
    "continue",
    "data",
    "else",
    "false",
    "fun",
    "if",
    "import",
    "interface",
    "is",
    "null",
    "object",
    "package",
    "return",
    "true",
    "val",
    "var",
    "when",
    "while",
  ],
  php: [
    "abstract",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "default",
    "echo",
    "else",
    "extends",
    "final",
    "foreach",
    "function",
    "if",
    "implements",
    "namespace",
    "new",
    "private",
    "protected",
    "public",
    "return",
    "static",
    "switch",
    "throw",
    "trait",
    "try",
    "while",
  ],
  python: [
    "and",
    "as",
    "async",
    "await",
    "break",
    "class",
    "continue",
    "def",
    "elif",
    "else",
    "except",
    "False",
    "finally",
    "for",
    "from",
    "if",
    "import",
    "in",
    "is",
    "lambda",
    "None",
    "not",
    "or",
    "pass",
    "raise",
    "return",
    "True",
    "try",
    "while",
    "with",
    "yield",
  ],
  ruby: [
    "begin",
    "break",
    "case",
    "class",
    "def",
    "do",
    "else",
    "elsif",
    "end",
    "false",
    "if",
    "module",
    "nil",
    "return",
    "self",
    "then",
    "true",
    "unless",
    "when",
    "while",
    "yield",
  ],
  rust: [
    "as",
    "async",
    "await",
    "break",
    "const",
    "continue",
    "crate",
    "else",
    "enum",
    "extern",
    "false",
    "fn",
    "for",
    "if",
    "impl",
    "in",
    "let",
    "loop",
    "match",
    "mod",
    "move",
    "mut",
    "pub",
    "ref",
    "return",
    "self",
    "Self",
    "static",
    "struct",
    "super",
    "trait",
    "true",
    "type",
    "unsafe",
    "use",
    "where",
    "while",
  ],
  shell: [
    "case",
    "do",
    "done",
    "elif",
    "else",
    "esac",
    "export",
    "fi",
    "for",
    "function",
    "if",
    "in",
    "local",
    "then",
    "while",
  ],
  sql: [
    "alter",
    "and",
    "as",
    "by",
    "case",
    "create",
    "delete",
    "desc",
    "distinct",
    "drop",
    "else",
    "end",
    "from",
    "group",
    "having",
    "in",
    "insert",
    "into",
    "join",
    "left",
    "limit",
    "not",
    "null",
    "on",
    "or",
    "order",
    "right",
    "select",
    "set",
    "table",
    "then",
    "update",
    "values",
    "when",
    "where",
  ],
  swift: [
    "as",
    "break",
    "case",
    "catch",
    "class",
    "continue",
    "default",
    "defer",
    "do",
    "else",
    "enum",
    "extension",
    "false",
    "for",
    "func",
    "guard",
    "if",
    "import",
    "in",
    "let",
    "nil",
    "protocol",
    "return",
    "self",
    "struct",
    "switch",
    "throw",
    "true",
    "try",
    "var",
    "while",
  ],
  toml: ["true", "false"],
  typescript: [
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "default",
    "else",
    "enum",
    "export",
    "extends",
    "finally",
    "for",
    "from",
    "function",
    "if",
    "implements",
    "import",
    "interface",
    "let",
    "new",
    "private",
    "protected",
    "public",
    "readonly",
    "return",
    "switch",
    "this",
    "throw",
    "try",
    "type",
    "typeof",
    "var",
    "while",
    "yield",
  ],
  yaml: ["true", "false", "null"],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeLanguage(language?: string | null): string {
  const normalized = (language ?? "").toLowerCase().trim();
  return LANGUAGE_ALIASES[normalized] ?? normalized;
}

export function supportsSyntaxHighlight(language?: string | null): boolean {
  const normalized = normalizeLanguage(language);
  return !PLAIN_LANGUAGES.has(normalized) && Boolean(patternsForLanguage(normalized).length);
}

function keywordPattern(language: string): Pattern | null {
  const words = KEYWORDS[language];
  if (!words?.length) return null;
  return {
    kind: language === "json" || language === "toml" || language === "yaml" ? "literal" : "keyword",
    regex: new RegExp(`\\b(?:${words.map(escapeRegExp).join("|")})\\b`, "gi"),
  };
}

function patternsForLanguage(language: string): Pattern[] {
  if (PLAIN_LANGUAGES.has(language)) return [];

  if (language === "html" || language === "xml") {
    return [
      { kind: "comment", regex: /<!--.*?-->/g },
      { kind: "tag", regex: /<\/?[A-Za-z][^>]*>/g },
      { kind: "string", regex: /(["'])(?:\\.|(?!\1).)*\1/g },
    ];
  }

  if (language === "markdown") {
    return [
      { kind: "comment", regex: /<!--.*?-->/g },
      { kind: "keyword", regex: /^#{1,6}\s.+/g },
      { kind: "string", regex: /`[^`]+`/g },
      { kind: "property", regex: /\[[^\]]+\]\([^)]+\)/g },
      { kind: "punctuation", regex: /(?:\*\*|__|~~).+?(?:\*\*|__|~~)/g },
    ];
  }

  const patterns: Pattern[] = [
    { kind: "string", regex: /(["'`])(?:\\.|(?!\1).)*\1/g },
    { kind: "number", regex: /\b(?:0x[\da-f]+|\d+(?:\.\d+)?)\b/gi },
  ];

  if (["python", "ruby", "shell", "yaml", "toml"].includes(language)) {
    patterns.push({ kind: "comment", regex: /#.*/g });
  } else if (language === "sql") {
    patterns.push({ kind: "comment", regex: /--.*|\/\*.*?\*\//g });
  } else if (language !== "json") {
    patterns.push({ kind: "comment", regex: /\/\/.*|\/\*.*?\*\//g });
  }

  if (["json", "yaml", "toml"].includes(language)) {
    patterns.push({ kind: "property", regex: /(?:^|[,{\s])["']?[-\w.]+["']?\s*:/g });
  }

  const keyword = keywordPattern(language);
  if (keyword) patterns.push(keyword);
  return patterns;
}

export function tokenizeSyntaxLine(line: string, language?: string | null): SyntaxToken[] {
  const normalized = normalizeLanguage(language);
  const patterns = patternsForLanguage(normalized);
  if (!patterns.length || !line) return [{ text: line }];

  const tokens: SyntaxToken[] = [];
  let cursor = 0;

  while (cursor < line.length) {
    let best: { index: number; text: string; kind: SyntaxTokenKind; order: number } | null = null;

    for (const [order, pattern] of patterns.entries()) {
      pattern.regex.lastIndex = cursor;
      const match = pattern.regex.exec(line);
      if (!match?.[0]) continue;
      const candidate = { index: match.index, text: match[0], kind: pattern.kind, order };
      if (
        !best ||
        candidate.index < best.index ||
        (candidate.index === best.index && candidate.order < best.order)
      ) {
        best = candidate;
      }
    }

    if (!best) {
      tokens.push({ text: line.slice(cursor) });
      break;
    }

    if (best.index > cursor) tokens.push({ text: line.slice(cursor, best.index) });
    tokens.push({ text: best.text, kind: best.kind });
    cursor = best.index + best.text.length;
  }

  return tokens;
}
