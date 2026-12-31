import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, posix } from "node:path";

const protectedHomeSuffixes = [
  "Library/Mail",
  "Library/Messages",
  "Library/Safari",
  "Library/Cookies",
  "Library/Calendars",
  "Library/Containers",
  "Library/Group Containers",
  "Library/Mobile Documents",
  "Library/Photos",
  "Library/HomeKit",
  "Library/Suggestions",
  "Library/Accounts",
  "Library/IdentityServices",
  "Library/Metadata/CoreSpotlight",
  "Library/Application Support/AddressBook",
  "Library/Application Support/CallHistoryDB",
  "Library/Application Support/CallHistoryTransactions",
  "Library/Application Support/com.apple.TCC",
  "Library/Application Support/MobileSync",
  "Library/Application Support/Knowledge",
  "Library/Application Support/FileProvider",
  "Desktop",
  "Documents",
  "Downloads",
  "Pictures",
  "Movies",
  "Music",
  "Library/CloudStorage",
] as const;
export type BoundaryDecision =
  | { action: "allow"; fallback?: string }
  | { action: "block"; reason: string; reasonCode: string; matchedRoot: string; fallback?: string };
export type ProtectedContext = {
  home?: string;
  repositoriesRoot?: string;
  worktreeRoot?: string;
  cwd: string;
  literals?: Record<string, string>;
  observeFilesystem?: boolean;
  homes?: string[];
};
const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
function homes(context: ProtectedContext): string[] {
  if (context.homes || !context.home) return context.homes || [];
  const literal = posix.normalize(context.home);
  if (context.observeFilesystem === false) return [literal];
  try {
    return [...new Set([literal, realpathSync.native(context.home)])];
  } catch {
    return [literal];
  }
}
export const withHomes = (context: ProtectedContext) => ({ ...context, homes: homes(context) });
const fold = (path: string) => path.toLowerCase();
function protectedLabel(path: string, context: ProtectedContext): string | undefined {
  const normalized = posix.normalize(path),
    folded = fold(normalized);
  for (const home of homes(context))
    for (const suffix of protectedHomeSuffixes)
      if (within(folded, fold(`${home}/${suffix}`))) return `home/${suffix}`;
  if (/^\/Volumes\/[^/]+(?:\/|$)/.test(normalized)) return "external volume";
  const user = normalized.match(/^\/Users\/[^/]+/);
  if (user && !homes(context).some((home) => within(fold(home), fold(user[0]))))
    return "other user's home";
  return undefined;
}
function broadLabel(path: string, context: ProtectedContext): string | undefined {
  const normalized = posix.normalize(path);
  if (["/", "/Users"].includes(normalized)) return normalized;
  for (const home of homes(context))
    for (const suffix of ["", "/Library", "/Library/Application Support"])
      if (fold(normalized) === fold(`${home}${suffix}`)) return `home${suffix}`;
  return undefined;
}
function deny(reasonCode: string, label: string, fallback?: string): BoundaryDecision {
  return {
    action: "block",
    reasonCode,
    matchedRoot: label,
    fallback,
    reason: `Blocked by Pivan tool boundary: ${reasonCode} (${label}).\nUse a targeted non-protected path instead.`,
  };
}
export function observeProtectedPath(
  input: string,
  context: ProtectedContext,
  traversal = false,
  glob = false,
): BoundaryDecision {
  const target = isAbsolute(input) ? input : `${context.cwd}/${input}`;
  const check = (path: string): BoundaryDecision => {
    const label = protectedLabel(path, context);
    if (label) return deny("protected-location", label);
    const broad = (traversal || glob) && broadLabel(path, context);
    return broad ? deny("broad-scan", broad) : { action: "allow" };
  };
  const lexical = check(target);
  if (lexical.action === "block") return lexical;
  if (context.observeFilesystem === false) return lexical;
  let current = "/",
    links = 0;
  const pending = target.split("/").filter(Boolean);
  while (pending.length) {
    const part = pending.shift()!;
    if (part === ".") continue;
    if (part === "..") {
      current = posix.dirname(current);
      continue;
    }
    const next = `${current === "/" ? "" : current}/${part}`;
    const protectedPart = protectedLabel(next, context);
    if (protectedPart) return deny("protected-location", protectedPart);
    let observedLink: string | undefined;
    try {
      if (lstatSync(next).isSymbolicLink() && ++links <= 40) observedLink = readlinkSync(next);
    } catch {
      observedLink = undefined;
    }
    if (observedLink !== undefined) {
      if (isAbsolute(observedLink)) current = "/";
      pending.unshift(...observedLink.split("/").filter(Boolean));
    } else {
      current = next;
    }
  }
  return check(current);
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const homeAsTilde = (text: string) => text.replace(/\$\{HOME\}|\$HOME(?![A-Za-z_0-9])/g, "~");
export function scanProtectedLiterals(text: string, context: ProtectedContext): BoundaryDecision {
  const source = homeAsTilde(text.replace(/\\([ /])/g, "$1"));
  const prefixes = ["~", ...homes(context)].map(escape).join("|");
  const end = "(?=/|[\\s'\"`;,):\\]}>]|$)";
  for (const suffix of protectedHomeSuffixes) {
    if (new RegExp(`(?:${prefixes})/${escape(suffix)}${end}`, "i").test(source))
      return deny("protected-location", `home/${suffix}`);
  }
  const candidates =
    source.match(
      /~?(?:\/(?:Application Support|Group Containers|Mobile Documents|[^/\s'"`;,)<>]+))+/gi,
    ) || [];
  for (const candidate of candidates) {
    const path = candidate.replace(/^~(?=\/)/, context.home || "~");
    const observed = observeProtectedPath(path, context);
    if (observed.action === "block") return observed;
  }
  const other = source.match(/\/Users\/[^/\s'"`;,)]+(?:\/[^\s'"`;,)]*)?/g) || [];
  for (const path of other) {
    const label = protectedLabel(path, context);
    if (label) return deny("protected-location", label);
  }
  if (/\/Volumes\/[^\s/'";,)]/.test(source)) return deny("protected-location", "external volume");
  const markers =
    /\b(?:Path\.home\s*\(\s*\)|os\.path\.expanduser\s*\(\s*['"]~['"]\s*\)|process\.env\.HOME|Deno\.env\.get\s*\(\s*['"]HOME['"]\s*\))/g;
  for (const marker of source.matchAll(markers)) {
    const tail = source.slice(
      marker.index! + marker[0].length,
      marker.index! + marker[0].length + 512,
    );
    const joined = tail.replace(/['"]\s*(?:\/|\+|,)\s*['"]/g, "/").replace(/^[\s/+,('"]+/, "");
    for (const suffix of protectedHomeSuffixes)
      if (new RegExp(`^${escape(suffix)}${end}`, "i").test(joined))
        return deny("protected-location", `home/${suffix}`);
  }
  return { action: "allow" };
}
export function literalFallback(
  text: string,
  context: ProtectedContext,
  cause: string,
): BoundaryDecision {
  const protectedResult = scanProtectedLiterals(text, context);
  if (protectedResult.action === "block")
    return deny("fallback-protected-literal", protectedResult.matchedRoot, cause);
  const roots = [
    "/",
    "/Users",
    ...homes(context).flatMap((home) => [
      home,
      `${home}/Library`,
      `${home}/Library/Application Support`,
    ]),
    "~",
    "~/Library",
    "~/Library/Application Support",
  ];
  for (const line of homeAsTilde(text).split(/[\n;|&]/)) {
    if (!/\b(?:find|rg|du|tree|mdfind|fd|rsync)\s|\b(?:grep|ls|cp)\s+[^\n]*-[^\s]*[rR]/.test(line))
      continue;
    for (const root of roots)
      if (
        new RegExp(
          `(?:^|[\\s'"])${escape(root)}(?=[\\s'"]|/[*?[]|$)`,
          root === "/Users" ? "" : "i",
        ).test(line)
      )
        return deny("broad-scan", "broad parent", cause);
  }
  return { action: "allow", fallback: cause };
}
