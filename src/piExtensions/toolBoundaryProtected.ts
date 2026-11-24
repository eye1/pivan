import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, posix } from "node:path";

/** The deny-only baseline policy. Strict's independent allow-list is not this table. */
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
  cwd: string;
  literals?: Record<string, string>;
  /** Replay must not substitute today's filesystem for historical observations. */
  observeFilesystem?: boolean;
};
const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
function homes(context: ProtectedContext): string[] {
  const result = context.home ? [posix.normalize(context.home)] : [];
  if (context.home && context.observeFilesystem !== false)
    try {
      result.push(realpathSync.native(context.home));
    } catch {
      /* literal policy still applies */
    }
  return [...new Set(result)];
}
function protectedLabel(path: string, context: ProtectedContext): string | undefined {
  const normalized = posix.normalize(path);
  for (const home of homes(context))
    for (const suffix of protectedHomeSuffixes)
      if (within(normalized, `${home}/${suffix}`)) return `home/${suffix}`;
  if (/^\/Volumes\/[^/]+(?:\/|$)/.test(normalized)) return "external volume";
  const user = normalized.match(/^\/Users\/[^/]+/);
  if (user && !homes(context).some((home) => user[0] === home || within(home, user[0])))
    return "other user's home";
  return undefined;
}
function broadLabel(path: string, context: ProtectedContext): string | undefined {
  const normalized = posix.normalize(path);
  if (["/", "/Users"].includes(normalized)) return normalized;
  for (const home of homes(context))
    for (const suffix of ["", "/Library", "/Library/Application Support"])
      if (normalized === `${home}${suffix}`) return `home${suffix}`;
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
/** Resolve physical components, including symlink/.. and missing write suffixes; no enumeration. */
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
  // Deny literal protected targets without probing a privacy-protected directory.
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
    try {
      if (lstatSync(next).isSymbolicLink() && ++links <= 40) {
        const destination = readlinkSync(next);
        if (isAbsolute(destination)) current = "/";
        pending.unshift(...destination.split("/").filter(Boolean));
        continue;
      }
    } catch {
      /* Missing suffixes still receive literal component checks. */
    }
    current = next;
  }
  return check(current);
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Literal scanning is confined to opaque programs or a reported parser failure. */
export function scanProtectedLiterals(text: string, context: ProtectedContext): BoundaryDecision {
  const source = text.replace(/\\([ /])/g, "$1");
  const prefixes = ["~", "$HOME", "${HOME}", ...homes(context)].map(escape).join("|");
  const end = "(?=/|[\\s'\"`;,):\\]}>]|$)";
  for (const suffix of protectedHomeSuffixes) {
    if (new RegExp(`(?:${prefixes})/${escape(suffix)}${end}`).test(source))
      return deny("protected-location", `home/${suffix}`);
  }
  // Include dot traversal and literal symlink spellings, not just direct table spellings.
  const candidates =
    source.match(
      /(?:~|\$HOME|\$\{HOME\})?(?:\/(?:Application Support|Group Containers|Mobile Documents|[^/\s'"`;,)<>]+))+/g,
    ) || [];
  for (const candidate of candidates) {
    const path = candidate.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, context.home || "~");
    const observed = observeProtectedPath(path, context);
    if (observed.action === "block") return observed;
  }
  const other = source.match(/\/Users\/[^/\s'"`;,)]+(?:\/[^\s'"`;,)]*)?/g) || [];
  for (const path of other) {
    const label = protectedLabel(path, context);
    if (label) return deny("protected-location", label);
  }
  if (/\/Volumes\/[^\s/'";,)]/.test(source)) return deny("protected-location", "external volume");
  // Home APIs followed by literal protected suffixes; home discovery alone is benign.
  const markers =
    /\b(?:Path\.home\s*\(\s*\)|os\.path\.expanduser\s*\(\s*['"]~['"]\s*\)|process\.env\.HOME|Deno\.env\.get\s*\(\s*['"]HOME['"]\s*\))/g;
  for (const marker of source.matchAll(markers)) {
    const tail = source.slice(
      marker.index! + marker[0].length,
      marker.index! + marker[0].length + 512,
    );
    const joined = tail.replace(/['"]\s*(?:\/|\+|,)\s*['"]/g, "/").replace(/^[\s/+,('"]+/, "");
    for (const suffix of protectedHomeSuffixes)
      if (new RegExp(`^${escape(suffix)}${end}`).test(joined))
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
  // Only traversal forms, never a bare slash/tilde in prose, trigger broad-parent fallback.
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
    "$HOME",
    "$HOME/Library",
    "$HOME/Library/Application Support",
  ];
  for (const line of text.replace(/\$\{HOME\}/g, "$HOME").split(/[\n;|&]/)) {
    if (!/\b(?:find|rg|du|tree|mdfind|fd|rsync)\s|\b(?:grep|ls|cp)\s+[^\n]*-[^\s]*[rR]/.test(line))
      continue;
    for (const root of roots)
      if (new RegExp(`(?:^|[\\s'"])${escape(root)}(?=[\\s'"]|/[*?[]|$)`).test(line))
        return deny("broad-scan", "broad parent", cause);
  }
  return { action: "allow", fallback: cause };
}
