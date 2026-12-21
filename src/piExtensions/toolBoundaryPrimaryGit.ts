import { isAbsolute, join, relative, sep } from "node:path";
import { observePhysicalPath } from "./toolBoundaryPaths.ts";
import type { BoundaryDecision, ProtectedContext } from "./toolBoundaryProtected.ts";

const movers = new Set([
  "checkout",
  "switch",
  "reset",
  "rebase",
  "merge",
  "pull",
  "cherry-pick",
  "revert",
  "am",
  "bisect",
  "stash",
  "restore",
  "clean",
]);
const globalFlags = new Set([
  "-p",
  "-P",
  "--paginate",
  "--no-pager",
  "--no-replace-objects",
  "--bare",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--noglob-pathspecs",
  "--icase-pathspecs",
  "--no-optional-locks",
  "--no-advice",
]);
const pathAt = (value: string, cwd: string | undefined) =>
  isAbsolute(value) ? value : cwd ? `${cwd}/${value}` : undefined;

function moverTargets(args: (string | undefined)[], cwd: string | undefined) {
  const overrides = new Map<string, string | undefined>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg) return [];
    if (!arg.startsWith("-")) {
      if (!movers.has(arg)) return [];
      return overrides.size
        ? [...overrides.values()].map((value) => (value ? pathAt(value, cwd) : undefined))
        : [cwd];
    }
    if (arg === "-C") {
      const value = args[++i];
      if (value !== "") cwd = value === undefined ? undefined : pathAt(value, cwd);
      continue;
    }
    const eq = arg.indexOf("=");
    const option = eq < 0 ? arg : arg.slice(0, eq);
    if (["--git-dir", "--work-tree"].includes(option)) {
      overrides.set(option, eq < 0 ? args[++i] : arg.slice(eq + 1));
      continue;
    }
    if (["-c", "--config-env", "--namespace", "--super-prefix"].includes(option)) {
      if (eq < 0) i++;
      continue;
    }
    if (!globalFlags.has(arg)) return [];
  }
  return [];
}

function relativeWithin(root: string, path: string) {
  const suffix = relative(root, path);
  return suffix === ".." || suffix.startsWith(`..${sep}`) || isAbsolute(suffix)
    ? undefined
    : suffix;
}

export function primaryGitRefusal(
  args: (string | undefined)[],
  cwd: string | undefined,
  context: ProtectedContext,
): BoundaryDecision {
  if (
    !context.repositoriesRoot ||
    !isAbsolute(context.repositoriesRoot) ||
    context.observeFilesystem === false
  )
    return { action: "allow" };
  const targets = moverTargets(args, cwd).filter((path): path is string => !!path);
  if (!targets.length) return { action: "allow" };
  const repos = observePhysicalPath(context.repositoriesRoot)?.canonical;
  if (!repos) return { action: "allow" };
  const trees =
    context.worktreeRoot && isAbsolute(context.worktreeRoot)
      ? observePhysicalPath(context.worktreeRoot)?.canonical
      : undefined;
  for (const target of targets) {
    const observed = observePhysicalPath(target, true);
    if (!observed) continue;
    const path = join(observed.canonical, ...observed.suffix);
    if (trees && relativeWithin(trees, path) !== undefined) continue;
    const label = relativeWithin(repos, path)?.split(sep)[0];
    if (!label || !relativeWithin(repos, observed.canonical)) continue;
    const primary = `'${join(repos, label).replace(/'/g, "'\\''")}'`;
    const git = `git -C ${primary}`;
    return {
      action: "block",
      reasonCode: "primary-checkout-move",
      matchedRoot: label,
      reason: [
        `Blocked by Pivan tool boundary: primary-checkout-move (${label}).`,
        "The shared primary clone must stay on its base branch.",
        `Read without moving HEAD: ${git} show 'origin/<base>:<path>', ls-tree -r 'origin/<base>', or grep '<pattern>' 'origin/<base>'.`,
        "Make changes in a task worktree from pivan-harness task-source-setup.",
        `For repair in Terminal, the operator runs ${git} status, then ${git} switch '<base>' once nothing needs saving.`,
      ].join("\n"),
    };
  }
  return { action: "allow" };
}
