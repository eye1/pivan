import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { AllowedRoots } from "./toolBoundaryLegacy";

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
  return (input, cwd, role) => {
    if (!input || /[\0\r\n]/.test(input) || input.length > 8192) return "unknown";
    const target = isAbsolute(input) ? input : `${cwd}/${input}`;
    const candidates: string[] = [];
    if (roots.workspaceRoot) candidates.push(roots.workspaceRoot);
    if (roots.bundledSkillsRoot && role !== "write") candidates.push(roots.bundledSkillsRoot);
    for (const [parent, depth] of [
      [roots.repositoriesRoot, 1],
      [roots.worktreeRoot, 2],
    ] as const) {
      if (!parent || !lexicalInside(target, parent)) continue;
      const parts = target.slice(parent.replace(/\/$/, "").length + 1).split("/");
      if (
        parts.length < depth ||
        parts.slice(0, depth).some((part) => !part || part === "." || part === "..")
      )
        continue;
      candidates.push(`${parent.replace(/\/$/, "")}/${parts.slice(0, depth).join("/")}`);
    }
    const selected = candidates.filter((root) => isAbsolute(root) && lexicalInside(target, root));
    if (!selected.length) return "forbidden";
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
              return !!root && inside(canonical, realpathSync.native(root));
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
            const parent = realpathSync.native(root);
            return (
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
