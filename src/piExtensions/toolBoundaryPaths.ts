import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { AllowedRoots } from "./toolBoundaryLegacy.ts";

type AccessRole = "read" | "traverse" | "cwd" | "write";
export type PathOutcome = "permitted" | "forbidden" | "unknown";
export type PathObserver = (path: string, cwd: string, role: AccessRole) => PathOutcome;
const inside = (target: string, root: string) => {
  const rest = relative(root, target);
  return rest === "" || (!isAbsolute(rest) && rest !== ".." && !rest.startsWith(`..${sep}`));
};
const lexicalInside = (target: string, root: string) =>
  target === root || target.startsWith(`${root.replace(/\/$/, "")}/`);

/** Only exact selected roots; parent repo/worktree containers are never scan roots. */
export function canonicalObserver(roots: AllowedRoots): PathObserver {
  const privacyParents = [
    "Application Support",
    "Mail",
    "Messages",
    "Photos",
    "Photo Booth Library",
    "Calendars",
    "Contacts",
    "Safari",
    "Containers",
    "Group Containers",
    "Mobile Documents",
  ];
  // Observe only the supplied home identity, never enumerate/read its contents.
  // Both spellings matter on macOS, where /var commonly resolves through /private.
  const homes = new Set(roots.home ? [roots.home] : []);
  let homeUnavailable = false;
  if (roots.home) {
    if (!isAbsolute(roots.home)) homeUnavailable = true;
    else
      try {
        homes.add(realpathSync.native(roots.home));
      } catch {
        homeUnavailable = true;
      }
  }
  const broad = (path: string) => {
    const value = path.replace(/\/+$/, "") || "/";
    if (
      [
        "/",
        "/Users",
        "/home",
        "/root",
        "/Library",
        "/Library/Application Support",
        ...homes,
      ].includes(value)
    )
      return true;
    if (/^\/(?:Users|home)\/[^/]+$/.test(value)) return true;
    const library = value.match(/^(\/Users\/[^/]+\/Library)(?:\/(.*))?$/);
    if (library && (!library[2] || privacyParents.includes(library[2]))) return true;
    return [...homes].some(
      (home) =>
        value === `${home}/Library` ||
        privacyParents.some((name) => value === `${home}/Library/${name}`),
    );
  };
  const rootObservation = (root: string | undefined): { path?: string; unavailable: boolean } => {
    if (!root || !isAbsolute(root) || broad(root)) return { unavailable: false };
    if (homeUnavailable) return { unavailable: true };
    try {
      const value = realpathSync.native(root);
      return broad(value) ? { unavailable: false } : { path: value, unavailable: false };
    } catch {
      return { unavailable: true };
    }
  };
  const canonicalRoot = (root: string | undefined) => rootObservation(root).path;
  return (input, cwd, role) => {
    if (!input || /[\0\r\n]/.test(input) || input.length > 8192) return "unknown";
    const target = isAbsolute(input) ? input : `${cwd}/${input}`;
    const candidates: string[] = [];
    let rootUnavailable = false;
    if (roots.workspaceRoot) candidates.push(roots.workspaceRoot);
    if (roots.bundledSkillsRoot && role !== "write") candidates.push(roots.bundledSkillsRoot);
    for (const [parent, depth] of [
      [roots.repositoriesRoot, 1],
      [roots.worktreeRoot, 2],
    ] as const) {
      if (!parent || !lexicalInside(target, parent)) continue;
      const parentObservation = rootObservation(parent);
      if (!parentObservation.path) {
        rootUnavailable ||= parentObservation.unavailable;
        continue;
      }
      const parts = target.slice(parent.replace(/\/$/, "").length + 1).split("/");
      if (
        parts.length < depth ||
        parts.slice(0, depth).some((part) => !part || part === "." || part === "..")
      )
        continue;
      candidates.push(`${parent.replace(/\/$/, "")}/${parts.slice(0, depth).join("/")}`);
    }
    const selected = candidates.filter((root) => {
      if (!lexicalInside(target, root)) return false;
      const observation = rootObservation(root);
      rootUnavailable ||= observation.unavailable;
      return !!observation.path;
    });
    if (!selected.length) return rootUnavailable ? "unknown" : "forbidden";
    try {
      let existing = target;
      const suffix: string[] = [];
      while (true) {
        try {
          lstatSync(existing); // broken links are existing, never missing ancestors
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT" || role !== "write")
            return "unknown";
          const parent = dirname(existing);
          const part = existing.slice(parent.length + (parent === "/" ? 0 : 1));
          if (!part || part === "." || part === ".." || parent === existing) return "unknown";
          suffix.unshift(part);
          existing = parent;
        }
      }
      const canonical = realpathSync.native(existing);
      const authorized =
        [roots.workspaceRoot, role !== "write" ? roots.bundledSkillsRoot : undefined].some(
          (root) => {
            try {
              const allowed = canonicalRoot(root);
              return !!allowed && inside(canonical, allowed);
            } catch {
              return false;
            }
          },
        ) ||
        (
          [
            [roots.repositoriesRoot, 1],
            [roots.worktreeRoot, 2],
          ] as const
        ).some(([root, depth]) => {
          if (!root) return false;
          try {
            const parent = canonicalRoot(root);
            return (
              !!parent &&
              inside(canonical, parent) &&
              relative(parent, canonical).split(sep).filter(Boolean).length >= depth
            );
          } catch {
            return false;
          }
        });
      if (!authorized) return "forbidden";
      // Unresolved suffixes are plain components only and cannot introduce a link
      // at observation time. Creation still has a documented check/use race.
      if (suffix.some((part) => part.includes("/") || part === ".." || part === "."))
        return "unknown";
      if (role === "cwd" && !lstatSync(canonical).isDirectory()) return "unknown";
      return "permitted";
    } catch {
      return "unknown";
    }
  };
}
