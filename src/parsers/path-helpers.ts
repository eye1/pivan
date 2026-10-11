// Path & file helpers

export function isChecklistPath(path: string) {
  return path.toLowerCase().endsWith("/checklist.md") || path.toLowerCase() === "checklist.md";
}

export function isTracePath(path: string) {
  return path.toLowerCase().endsWith("/trace.md") || path.toLowerCase() === "trace.md";
}

export function inferLanguage(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "json":
    case "jsonc":
    case "jsonl":
      return "json";
    case "md":
      return "markdown";
    case "rs":
      return "rust";
    case "css":
    case "scss":
    case "sass":
    case "less":
      return "css";
    case "html":
    case "htm":
    case "xml":
    case "svg":
      return "html";
    case "yml":
    case "yaml":
      return "yaml";
    case "py":
      return "python";
    case "sh":
    case "bash":
    case "zsh":
    case "fish":
      return "shell";
    case "toml":
    case "ini":
    case "conf":
    case "cfg":
      return "toml";
    case "sql":
      return "sql";
    case "go":
      return "go";
    case "rb":
      return "ruby";
    case "php":
      return "php";
    case "java":
      return "java";
    case "kt":
    case "kts":
      return "kotlin";
    case "c":
    case "h":
      return "c";
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
      return "cpp";
    case "swift":
      return "swift";
    default:
      return "plaintext";
  }
}

export function joinPath(parent: string, child: string) {
  return parent.endsWith("/") ? `${parent}${child}` : `${parent}/${child}`;
}

export function dirnamePath(path: string) {
  const trimmed = path.replace(/\/$/, "");
  const lastSlashIndex = trimmed.lastIndexOf("/");
  return lastSlashIndex > 0 ? trimmed.slice(0, lastSlashIndex) : trimmed;
}

export function isImagePath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"].includes(extension);
}

export function isTextPreviewPath(path: string) {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  const extension = name.includes(".") ? (name.split(".").pop()?.toLowerCase() ?? "") : "";

  if (
    [
      "dockerfile",
      "makefile",
      "readme",
      "license",
      "procfile",
      ".gitignore",
      ".gitattributes",
      ".gitmodules",
      ".editorconfig",
      ".npmrc",
      ".nvmrc",
      ".prettierignore",
      ".prettierrc",
      ".prettierrc.json",
      ".prettierrc.js",
      ".eslintrc",
      ".eslintrc.js",
      ".eslintrc.cjs",
      ".eslintrc.json",
      ".env",
    ].includes(name)
  )
    return true;

  if (name.startsWith(".env.")) return true;

  return [
    "md",
    "txt",
    "log",
    "js",
    "jsx",
    "ts",
    "tsx",
    "mjs",
    "cjs",
    "json",
    "jsonc",
    "jsonl",
    "rs",
    "css",
    "scss",
    "sass",
    "less",
    "html",
    "htm",
    "xml",
    "svg",
    "yml",
    "yaml",
    "toml",
    "ini",
    "conf",
    "cfg",
    "sh",
    "bash",
    "zsh",
    "fish",
    "sql",
    "graphql",
    "gql",
    "py",
    "java",
    "kt",
    "kts",
    "go",
    "rb",
    "php",
    "c",
    "h",
    "cc",
    "cpp",
    "cxx",
    "hpp",
    "swift",
    "gradle",
    "properties",
    "csv",
    "lock",
  ].includes(extension);
}

export function isExternalUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

export function normalizePath(path: string) {
  const isAbsolute = path.startsWith("/");
  const segments = path.split("/");
  const normalized: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      normalized.pop();
      continue;
    }
    normalized.push(segment);
  }

  return `${isAbsolute ? "/" : ""}${normalized.join("/")}`;
}

export function resolveMarkdownPath(baseFilePath: string, target: string | null | undefined) {
  const href = target?.trim();
  if (!href || href.startsWith("#") || isExternalUrl(href)) return href ?? null;

  const [pathWithoutHash] = href.split("#");
  const [pathWithoutQuery] = pathWithoutHash.split("?");
  if (!pathWithoutQuery) return null;

  if (pathWithoutQuery.startsWith("/")) return normalizePath(pathWithoutQuery);
  return normalizePath(joinPath(dirnamePath(baseFilePath), pathWithoutQuery));
}

export function normalizeNewFileName(name: string | null | undefined, extension: "md" | "txt") {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return trimmed.toLowerCase().endsWith(`.${extension}`) ? trimmed : `${trimmed}.${extension}`;
}

export function buildTabId(path: string, kind: string) {
  return `${kind}:${path}`;
}

/** Split a relative file path into directory and filename components. */
export function splitFilePath(path: string): { dir: string; filename: string } {
  const lastSlash = path.lastIndexOf("/");
  if (lastSlash < 0) return { dir: "", filename: path };
  return {
    dir: path.slice(0, lastSlash),
    filename: path.slice(lastSlash + 1),
  };
}

export function isNewGitStatus(status: string) {
  return status === "??" || status.includes("A");
}
