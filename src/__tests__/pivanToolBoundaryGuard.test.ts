import { afterEach, describe, expect, it, vi } from "vitest";

import {
  decideBashCommand,
  decideToolCall,
  extractPathCandidates,
  resolveAllowedRoots,
  type AllowedRoots,
} from "../piExtensions/pivanToolBoundaryGuard";

const roots: AllowedRoots = {
  home: "/Users/eyeone",
  workspaceRoot: "/Users/eyeone/IdeaProjects/km-repo-tasks",
  repositoriesRoot: "/Users/eyeone/Library/Application Support/com.pivan.app/repositories",
  worktreeRoot: "/Users/eyeone/Library/Application Support/com.pivan.app/worktrees",
};

describe("pivanToolBoundaryGuard", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("resolves selected workspace and Pivan-owned roots from the launch environment", () => {
    vi.stubEnv("HOME", "/Users/eyeone");
    vi.stubEnv("PIVAN_WORKSPACE_ROOT", "/Users/eyeone/IdeaProjects/km-repo-tasks");
    vi.stubEnv(
      "PIVAN_REPOSITORIES_ROOT",
      "/Users/eyeone/Library/Application Support/com.pivan.app/repositories",
    );
    vi.stubEnv(
      "PIVAN_WORKTREE_ROOT",
      "/Users/eyeone/Library/Application Support/com.pivan.app/worktrees",
    );

    expect(resolveAllowedRoots({ cwd: "/tmp/ignored" })).toEqual(roots);
  });

  it("allows exact selected-workspace paths", () => {
    expect(
      decideToolCall("read", { path: "/Users/eyeone/IdeaProjects/km-repo-tasks/AGENTS.md" }, roots),
    ).toEqual({
      action: "allow",
    });
    expect(
      decideBashCommand(
        'rg -n -- "permission" "/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui"',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("allows concrete canonical repository and task-worktree child paths under Application Support", () => {
    expect(
      decideBashCommand(
        'git -C "/Users/eyeone/Library/Application Support/com.pivan.app/worktrees/pivan/e0007-t0680-bound-pi-tool-access" status --short',
        roots,
      ),
    ).toEqual({ action: "allow" });
    expect(
      decideBashCommand(
        'rg -n -- "pi_rpc_command_args" "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/src-tauri/src/pi_rpc_ops.rs"',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("allows exact-repo searches when the search pattern mentions Pivan repository root examples", () => {
    expect(
      decideBashCommand(
        'rg -n -- "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}" "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/docs"',
        roots,
      ),
    ).toEqual({ action: "allow" });

    expect(
      decideBashCommand(
        'grep -R -- "$HOME/Library/Application Support/com.pivan.app/repositories" "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/src"',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("allows grep-like path-looking search patterns after option operands when paths are scoped", () => {
    expect(
      decideBashCommand(
        'rg -n --heading --max-columns 220 -- "OPENAI_API_KEY|/Users/example|Application Support" "/Users/eyeone/IdeaProjects/km-repo-tasks/epics"',
        roots,
      ),
    ).toEqual({ action: "allow" });

    expect(
      decideBashCommand(
        'git -C "/Users/eyeone/IdeaProjects/km-repo-tasks" diff origin/main...HEAD -- src | rg -n --max-columns 220 -- "^\\+.*(/Users/|Application Support)"',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("allows grep-like pattern options with path-looking pattern text when paths are scoped", () => {
    expect(
      decideBashCommand(
        'grep -R -n -e "/Users/example" "/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0005-pivan"',
        roots,
      ),
    ).toEqual({ action: "allow" });

    expect(
      decideBashCommand(
        'rg -n --regexp "/Users/example|Application Support" "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/docs"',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("continues blocking broad grep-like filesystem targets after safe patterns", () => {
    for (const command of [
      'rg -n --max-columns 220 -- "safe pattern" /Users',
      'rg -n -- "/Users as pattern text" /Users',
      'rg -n --max-count 20 -- "safe" "$HOME/Library/Application Support/com.pivan.app/repositories"',
      'grep -R -n -e "safe" "$HOME/Library/Messages"',
      'rg -n --heading --max-columns 220 -- "safe" "/Users/eyeone/Library/Application Support/com.apple.Safari"',
      'rg --files "/Users"',
      'grep -f "/Users/eyeone/IdeaProjects/km-repo-tasks/patterns.txt" "/Users"',
    ]) {
      expect(decideBashCommand(command, roots).action).toBe("block");
    }
  });

  it("allows standard Pivan repositories-root default expressions for concrete repository children", () => {
    expect(
      decideBashCommand(
        'rg -n -- "pivanToolBoundaryGuard" "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan/src"',
        roots,
      ),
    ).toEqual({ action: "allow" });

    expect(
      decideBashCommand(
        'repo="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan"; git -C "$repo" status --short',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("allows helper commands with exact Pivan paths embedded in quoted evidence", () => {
    expect(
      decideBashCommand(
        'python3 "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/scripts/kanban_session_transition.py" "/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui/T0697-ai-trace-tool-result-scroller" --phase implementation --next-action "Continue" --evidence "Task worktree ready at /Users/eyeone/Library/Application Support/com.pivan.app/worktrees/pivan/t0697-ai-trace-tool-result-scroller and primary repo /Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan"',
        roots,
      ),
    ).toEqual({ action: "allow" });

    expect(
      decideBashCommand(
        'pivan-harness trace append "/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui/T0693-isolate-create-epic-tests-from-real-workspace/trace.md" --bullet "Worktree: /Users/eyeone/Library/Application Support/com.pivan.app/worktrees/pivan/t0693-isolate-create-epic-tests-from-real-workspace"',
        roots,
      ),
    ).toEqual({ action: "allow" });
  });

  it("blocks helper commands that mention broad or non-Pivan Application Support paths", () => {
    for (const command of [
      'pivan-harness trace append "/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui/T0693-isolate-create-epic-tests-from-real-workspace/trace.md" --bullet "Root: /Users/eyeone/Library/Application Support"',
      'python3 "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/scripts/kanban_session_transition.py" task --evidence "Repository parent: /Users/eyeone/Library/Application Support/com.pivan.app/repositories"',
      'python3 "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/scripts/kanban_session_transition.py" task --evidence "Worktree repo parent: /Users/eyeone/Library/Application Support/com.pivan.app/worktrees/pivan"',
      'pivan-harness trace append task/trace.md --bullet "Other app data: /Users/eyeone/Library/Application Support/com.apple.Safari/Cache.db"',
    ]) {
      expect(decideBashCommand(command, roots).action).toBe("block");
    }
  });

  it("blocks broad home, user, and application-support discovery roots", () => {
    for (const command of [
      'find "$HOME" -name repohub-gui',
      'rg -n "token" /Users',
      "ls ~/Library/Application\\ Support",
      'rg -n -- "token" "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"',
      'rg -n -- "token" "$HOME/Library/Application Support/com.pivan.app/repositories"',
    ]) {
      const decision = decideBashCommand(command, roots);
      expect(decision.action).toBe("block");
      if (decision.action === "block") {
        expect(decision.reason).toContain("Blocked by Pivan tool boundary");
        expect(decision.reason).toContain(
          "exact selected workspace, repository, or task-worktree path",
        );
      }
    }
  });

  it("blocks privacy roots and common app-data categories for file tools", () => {
    const blockedInputs = [
      { toolName: "read", input: { path: "~/Library/Messages/chat.db" } },
      { toolName: "find", input: { path: "/Users" } },
      { toolName: "write", input: { path: "~/Library/Containers/com.apple.mail/out.txt" } },
      { toolName: "ls", input: { root: "~/Library/Mobile Documents" } },
    ];

    for (const { toolName, input } of blockedInputs) {
      expect(decideToolCall(toolName, input, roots).action).toBe("block");
    }
  });

  it("blocks inline scripts that compute home paths before execution", () => {
    const decision = decideBashCommand(
      "python3 - <<'PY'\nfrom pathlib import Path\nprint(Path.home().rglob('*'))\nPY",
      roots,
    );

    expect(decision.action).toBe("block");
    if (decision.action === "block") expect(decision.matchedRoot).toBe("Path.home()");
  });

  it("extracts path-like strings defensively from grep/find/ls shapes", () => {
    expect(extractPathCandidates("grep", { query: "token", path: "/Users" })).toEqual(["/Users"]);
    expect(
      extractPathCandidates("ls", {
        paths: ["/Users/eyeone/IdeaProjects/km-repo-tasks", "~/Library"],
      }),
    ).toEqual(["/Users/eyeone/IdeaProjects/km-repo-tasks", "~/Library"]);
  });
});
