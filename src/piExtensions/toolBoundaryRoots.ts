export type AllowedRoots = {
  workspaceRoot?: string;
  repositoriesRoot?: string;
  worktreeRoot?: string;
  bundledSkillsRoot?: string;
  taskPath?: string;
  home?: string;
};
/** Strict context roots are not the deny-only baseline's access policy. */
export function resolveAllowedRoots(ctx: { cwd?: string } = {}): AllowedRoots {
  const normalize = (value: string | undefined) =>
    value
      ?.replace(/\\/g, "/")
      .replace(/\/+/g, "/")
      .replace(/(.+)\/$/, "$1") || undefined;
  const home = normalize(process.env.HOME);
  return {
    home,
    workspaceRoot: normalize(process.env.PIVAN_WORKSPACE_ROOT || ctx.cwd),
    repositoriesRoot:
      normalize(process.env.PIVAN_REPOSITORIES_ROOT) ||
      (home ? `${home}/Library/Application Support/com.pivan.app/repositories` : undefined),
    worktreeRoot:
      normalize(process.env.PIVAN_WORKTREE_ROOT) ||
      (home ? `${home}/Library/Application Support/com.pivan.app/worktrees` : undefined),
    bundledSkillsRoot: normalize(process.env.PIVAN_BUILTIN_SKILLS_ROOT),
  };
}
