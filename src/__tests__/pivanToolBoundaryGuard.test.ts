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
    // Launch roots must not inherit the running app's bundled skill generation.
    vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", undefined);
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

  it("grants only exact app-owned bundled skill reads, never parents, escapes or mutations", () => {
    const bundledSkillsRoot =
      "/Users/eyeone/Library/Application Support/com.pivan.app/harness-skills/generation/.agents/skills";
    const bundled = { ...roots, bundledSkillsRoot };
    const path = `${bundledSkillsRoot}/rh-task/task-state.md`;
    for (const tool of ["read", "grep", "find", "ls"]) {
      expect(decideToolCall(tool, { path }, bundled)).toEqual({ action: "allow" });
    }
    for (const tool of ["write", "edit"]) {
      expect(decideToolCall(tool, { path }, bundled).action).toBe("block");
    }
    for (const invalid of [
      `${bundledSkillsRoot}/../../../../other/file.md`,
      `${bundledSkillsRoot}-sibling/rh-task/SKILL.md`,
      bundledSkillsRoot.replace("/.agents/skills", ""),
    ]) {
      expect(decideToolCall("read", { path: invalid }, bundled).action).toBe("block");
    }
    expect(decideToolCall("read", { path }, roots).action).toBe("block");
    expect(decideBashCommand(`rm "${path}"`, bundled).action).toBe("block");
    vi.stubEnv("PIVAN_BUILTIN_SKILLS_ROOT", bundledSkillsRoot);
    expect(resolveAllowedRoots().bundledSkillsRoot).toBe(bundledSkillsRoot);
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

  describe("scoped search slash data (inert reconstruction)", () => {
    const files = Array.from(
      { length: 6 },
      (_, index) => `'${roots.workspaceRoot}/tests/test_${index + 1}.py'`,
    ).join(" ");
    const pattern = `'str(PACKAGE / "cli.py")'`;

    it.each(["rg -n --", "grep -n --", "rg -n -e", "grep -n -e", "rg --regexp"])(
      "allows proven pattern data with six scoped operands: %s",
      (prefix) => {
        expect(decideBashCommand(`${prefix} ${pattern} ${files}`, roots)).toEqual({
          action: "allow",
        });
      },
    );

    it("preserves explicit attached and repeated pattern options", () => {
      for (const options of ["-e/", "--regexp=/", `-e ${pattern} -e 'another / pattern'`]) {
        expect(decideBashCommand(`rg ${options} ${files}`, roots)).toEqual({ action: "allow" });
        expect(decideBashCommand(`rg ${options} ${files} '/'`, roots).action).toBe("block");
      }
    });

    it.each([
      "/",
      "'/'",
      '"/"',
      "/; true",
      "/ | head -n 1",
      "~",
      '"$HOME"',
      "/Users",
      '"$HOME/Library/Application Support"',
      '"$HOME/Library/Application Support/com.pivan.app/repositories"',
      '"$HOME/Library/Application Support/com.pivan.app/worktrees/pivan"',
      '"$HOME/Library/Containers"',
      '"$HOME/Library/Messages"',
      '"$HOME/Library/Mobile Documents"',
      '"$HOME/Library/Application Support/another.app"',
    ])("preserves real search operands: %s", (operand) => {
      expect(decideBashCommand(`rg -n -- ${pattern} ${files} ${operand}`, roots).action).toBe(
        "block",
      );
    });

    it.each([
      `rg -n -- ${pattern} ${files}; ls /`,
      `find /; grep -n -- ${pattern} ${files}`,
      `rg -n -- ${pattern} ${files} > "$HOME/Library/Messages/out"`,
      `rg --files /`,
      `rg -f / ${files}`,
      `grep --file / ${files}`,
      `rg -f '/' ${files}`,
      `grep --file "/" ${files}`,
      `rg -n -- ${pattern} ${files}; ls '/'`,
      `find "/"; grep -n -- ${pattern} ${files}`,
      `bash -c 'rg -n "str(PACKAGE / cli.py)" /'`,
      `echo 'rg -n "str(PACKAGE / cli.py)" /' | sh`,
      `rg --opaque / ${pattern} ${files}`,
      `command rg -n -- ${pattern} /`,
      `rg -n -- 'safe / $(ls /Users)' ${files}`,
      `rg -n -- "safe / $(ls /Users)" ${files}`,
      `rg -n -- 'safe / Path.home()' ${files}`,
      `rg -n -- 'safe / '${files}`,
      `rg -n -- 'safe / ${files}`,
    ])("does not hide actual or uncertain filesystem intent: %s", (command) => {
      expect(decideBashCommand(command, roots).action).toBe("block");
    });
  });

  describe("static trace duration data (inert reconstruction)", () => {
    const trace = `${roots.workspaceRoot}/epics/E0005-pivan/T1379-tool-boundary-scoped-search-trace-data/trace.md`;
    const prefix = `pivan-harness trace append '${trace}' --bullet`;

    it.each(["~39s", "~0.25ms", "(~2m)", "~1.5h.", "took ~39s; done", "~39s, ~2m!"])(
      "allows only duration tokens in static quoted bullets: %s",
      (text) => {
        for (const quote of ["'", '"']) {
          expect(decideBashCommand(`${prefix} ${quote}${text}${quote}`, roots)).toEqual({
            action: "allow",
          });
        }
      },
    );
    it("checks multiple bullets independently", () => {
      expect(decideBashCommand(`${prefix} '~39s' --bullet "~2m"`, roots)).toEqual({
        action: "allow",
      });
    });

    it.each([
      "~",
      "~/Library",
      "$HOME",
      "/Users",
      "/Users/eyeone/Library/Messages",
      "~39s/child",
      "~39seconds",
      "~39s.child",
      "~39s_suffix",
      "~.5s",
      "~39S",
      "~39s and $DYNAMIC",
      "~39s and `date`",
      "~39s and $(date)",
    ])("does not exempt non-duration or dynamic content: %s", (text) => {
      expect(decideBashCommand(`${prefix} '${text}'`, roots).action).toBe("block");
    });

    it.each([
      `${prefix} '~39s /Users'`,
      `${prefix} '~39s' --bullet '$HOME'`,
      `${prefix} '~39s'; ls /Users`,
      `ls /Users; ${prefix} '~39s'`,
      `${prefix} '~39s' > /Users/eyeone/Library/Messages/out`,
      `${prefix} '~39s' | sh`,
      `true | ${prefix} '~39s'`,
      `${prefix} '~39s' <(ls /Users)`,
      `${prefix} '~39s'; find /`,
      `${prefix} '~39s' --bullet '~'`,
      `${prefix} '~39s and Path.home()'`,
      `${prefix} '~39s and ~/Library/Containers'`,
      `${prefix} '~39s' --bullet '~39s/child'`,
      `${prefix} '~39s' --opaque safe`,
      `${prefix} '~39s'suffix`,
      `${prefix} '~39s`,
      `${prefix} "~39s $DYNAMIC"`,
      `command ${prefix} '~39s'`,
      `my-${prefix} '~39s'`,
      `bash -c "${prefix} '~39s'"`,
      `pivan-harness trace append '/Users/trace.md' --bullet '~39s'`,
      `pivan-harness trace append '${roots.workspaceRoot}/trace.md' --bullet '~39s'`,
      `pivan-harness trace append '${trace.replace("trace.md", "traceXmd")}' --bullet '~39s'`,
      `pivan-harness trace append '${trace.replace("km-repo-tasks", "km-repo-tasks-sibling")}' --bullet '~39s'`,
      `pivan-harness trace append '${trace.replace("/T1379", "/../T1379")}' --bullet '~39s'`,
    ])("retains unsupported contexts and other evidence: %s", (command) => {
      expect(decideBashCommand(command, roots).action).toBe("block");
    });
  });

  describe("T0214 bounded trace and guidance data (never executed)", () => {
    const taskPath = `${roots.workspaceRoot}/epics/E0001-harness-improvements/T0214-boundary-repair`;
    const bound = { ...roots, taskPath };
    const trace = `pivan-harness trace append "\${PIVAN_TASK_PATH}/trace.md" --note 'Measured ~0.25s' --bullet 'Capture took ~100ms.'`;
    const bundledSkillsRoot = `${roots.home}/Library/Application Support/com.pivan.app/harness-skills/generation/.agents/skills`;
    const bundled = { ...bound, bundledSkillsRoot };
    const helper = `${bundledSkillsRoot}/rh-task/task-state.md`;
    const read = `rg -n -- '^## ' "${helper}"`;

    it.each([
      trace,
      trace.replace("${PIVAN_TASK_PATH}", "$PIVAN_TASK_PATH"),
      trace.replace('"${PIVAN_TASK_PATH}/trace.md"', `'${taskPath}/trace.md'`),
      `${trace} --bullet '~2m, ~1h!'`,
      trace.replace(
        "--note 'Measured ~0.25s' --bullet 'Capture took ~100ms.'",
        "--bullet '~100ms' --note '~0.25s'",
      ),
      `node '/fixture/capture.mjs' > '/fixture/output.json'\n${trace}`,
      `git -C '${roots.workspaceRoot}' status --short && ${trace}`,
    ])("recognizes proven trace argument roles: %s", (command) => {
      expect(decideBashCommand(command, bound)).toEqual({ action: "allow" });
    });

    it.each([
      [trace, roots],
      [trace, { ...bound, taskPath: "/Users" }],
      [trace.replace("${PIVAN_TASK_PATH}", "${UNBOUND}"), bound],
      [trace.replace('"${PIVAN_TASK_PATH}/trace.md"', "'${PIVAN_TASK_PATH}/trace.md'"), bound],
      [`PIVAN_TASK_PATH=/Users; ${trace}`, bound],
      [`export PIVAN_TASK_PATH=/Users; ${trace}`, bound],
      [`eval 'PIVAN_TASK_PATH=/Users'; ${trace}`, bound],
      [`source '/fixture/context'; ${trace}`, bound],
      [`node '/fixture/capture.mjs' <<'EOF'\n${trace}\nEOF`, bound],
      [`${trace} > '${helper}'`, bundled],
      [`${trace}; rm '${helper}'`, bundled],
      [`${trace}; ls /Users`, bound],
      [`${trace}; ls /`, bound],
      [`${trace} --bullet '~100ms/child'`, bound],
      [`${trace} --note '~100ms.child'`, bound],
      [`${trace} --note '~100ms_suffix'`, bound],
      [`${trace} --note '~100seconds'`, bound],
      [`${trace} --note '~/Library'`, bound],
      [`${trace} --note '~'`, bound],
      [`${trace} --note '~100ms'after`, bound],
      [`${trace} --note '~100ms`, bound],
      [`${trace} --bullet '~100ms /Users/eyeone/Library/Messages'`, bound],
      [`${trace}; ls '$HOME'`, bound],
      [`${trace}; rg --files '$HOME/Library/Application Support'`, bound],
      [trace, { ...bound, taskPath: `${taskPath}/..` }],
      [`${trace} --bullet '~user'`, bound],
      [`${trace} --bullet '$(ls /Users)'`, bound],
      [`${trace} --bullet '\`ls /Users\`'`, bound],
      [`${trace} | sh`, bound],
      [`if true; then ${trace}; fi`, bound],
    ] as const)("retains unproven contexts and adjacent targets: %s", (command, context) => {
      expect(decideBashCommand(command, context).action).toBe("block");
    });

    it.each([read, read.replace("rg -n", "grep -n"), `${read}; ${trace}`])(
      "admits only direct bounded guidance readers: %s",
      (command) => expect(decideBashCommand(command, bundled)).toEqual({ action: "allow" }),
    );
    it.each([
      `rm '${helper}'`,
      `touch '${helper}'`,
      `python3 '${helper}'`,
      `${read}; rm '${helper}'`,
      `${read} | sh`,
      `${read} | head -n 20`,
      `true | ${read}`,
      `${read} && rm '${helper}'`,
      `${read}; ls '$HOME/Library/Messages'`,
      `${read}; ls /Users`,
      `${read} > '${helper}'`,
      read.replace("rg -n", "rg --follow -n"),
      read.replace("rg -n", "rg --pre sh -n"),
      read.replace("rg -n", "grep -R -n"),
      read.replace("rg -n", "command rg -n"),
      read.replace(helper, bundledSkillsRoot),
      read.replace(helper, `${bundledSkillsRoot}/../other.md`),
      read.replace(helper, `${bundledSkillsRoot}-sibling/helper.md`),
      read.replace(helper, bundledSkillsRoot.replace("/.agents/skills", "")),
      `${read} '/Users'`,
      `bash -c '${read}'`,
      `rg -n -- "$(ls /Users)" '${helper}'`,
    ])("does not grant bundled mutation, traversal or opaque readers: %s", (command) => {
      expect(decideBashCommand(command, bundled).action).toBe("block");
    });
    it("requires the advertised root", () => {
      expect(decideBashCommand(read, bound).action).toBe("block");
    });
  });

  describe("T0219 literal trace stdin heredocs (never executed)", () => {
    const taskPath = `${roots.workspaceRoot}/epics/E0001-harness-improvements/T0219-boundary-repair`;
    const bound = { ...roots, taskPath };
    const body = "- Recorded reviewed synthetic inputs (~247 MB); this is literal trace data.";
    const header = `pivan-harness trace append "$PIVAN_TASK_PATH/trace.md" --stdin`;
    const stdin = (head: string, text = body, tag = "TRACE_BODY") =>
      `${head} <<'${tag}'\n${text}\n${tag}`;
    const batch = `${stdin(header)}\ncd '${roots.workspaceRoot}' && npm run build > '${roots.workspaceRoot}/out.log' 2>&1; printf 'exit=%s\\n' "$?"; tail -n 22 '${roots.workspaceRoot}/out.log'`;

    it.each([
      stdin(header),
      stdin(header.replace("$PIVAN_TASK_PATH", "${PIVAN_TASK_PATH}")),
      stdin(`pivan-harness trace append '${taskPath}/trace.md' --stdin`),
      stdin(header, `${body}\n- Second line with $(not-run), \`tick\`, a | b; c && d > e`),
      stdin(header, "TRACE_BODY_NOT_END\n~247 MB"),
      stdin(header, ` TRACE_BODY\n~247 MB\nTRACE_BODY `),
      batch,
      `${batch.replace("TRACE_BODY", "EOF").replace("TRACE_BODY", "EOF")}`,
    ])("treats only the proven literal body as data: %s", (command) => {
      expect(decideBashCommand(command, bound)).toEqual({ action: "allow" });
    });

    it.each([
      [stdin(header), roots],
      [stdin(header), { ...bound, taskPath: "/Users" }],
      [`PIVAN_TASK_PATH=/Users; ${stdin(header)}`, bound],
      [`${stdin(header)}\nls /Users`, bound],
      [`${stdin(header)}\nls ~/Library/Messages`, bound],
      [`ls ~/Library/Messages\n${stdin(header)}`, bound],
      [`${stdin(header)}\ncat '$HOME/Library/Messages/x'`, bound],
      [`${stdin(header)} > ~/out`, bound],
      [stdin(`${header} --note '~/Library'`), bound],
      [stdin(`${header} > ~/out`), bound],
      [stdin(`${header} 2> /Users/x`), bound],
      [`${header} <<TRACE_BODY\n~247 MB\nTRACE_BODY`, bound],
      [`${header} <<"TRACE_BODY"\n~247 MB\nTRACE_BODY`, bound],
      [`${header} <<-'TRACE_BODY'\n~247 MB\nTRACE_BODY`, bound],
      [`${header} <<'TRACE_BODY'\n~247 MB`, bound],
      [`${header} <<'TRACE_BODY'\n~247 MB\nTRACE_BODY `, bound],
      [`${header} <<'TRACE_BODY'\n~247 MB\n TRACE_BODY`, bound],
      [`${header} <<'TRACE_BODY'\n~247 MB\nTRACE_BODYX`, bound],
      [`${header} <<'TRACE_BODY'\n~247 MB\nTRACE_BODYX\nTRACE_BODY\nls /Users`, bound],
      [`${header} <<'OTHER'\n~247 MB\nTRACE_BODY`, bound],
      [`${stdin(header)}\ncat <<'TWO'\n~/x\nTWO`, bound],
      [`${header} <<'A' <<'B'\n~247 MB\nA\nB`, bound],
      [`${header} --stdin <<'TRACE_BODY'\n~247 MB\nTRACE_BODY`, bound],
      [stdin(`${header} < /Users/x`), bound],
      [stdin(`${header} | cat`), bound],
      [stdin(`${header} && true`), bound],
      [stdin(`(${header})`), bound],
      [stdin(`sh -c '${header}'`), bound],
      [stdin(`eval ${header}`), bound],
      [stdin(`env ${header}`), bound],
      [stdin(header.replace("pivan-harness", "./pivan-harness")), bound],
      [stdin(header.replace("--stdin", "--stdin --bullet x")), bound],
      [stdin(header.replace("$PIVAN_TASK_PATH/trace.md", "$PIVAN_TASK_PATH/other.md")), bound],
      [stdin(header.replace("$PIVAN_TASK_PATH", "$PIVAN_TASK_PATH/..")), bound],
      [
        stdin(header.replace('"$PIVAN_TASK_PATH/trace.md"', `'${roots.workspaceRoot}/trace.md'`)),
        bound,
      ],
      [
        stdin(header.replace('"$PIVAN_TASK_PATH/trace.md"', "'${PIVAN_TASK_PATH}/trace.md'")),
        bound,
      ],
      [stdin(header, body, "EOF").replace("pivan-harness", "node"), bound],
      [stdin("node '/fixture/capture.mjs'"), bound],
      [stdin("python3 -"), bound],
      [stdin("bash"), bound],
      [`source '/fixture/context'; ${stdin(header)}`, bound],
      [`eval 'PIVAN_TASK_PATH=/Users'; ${stdin(header)}`, bound],
    ] as const)("retains unproven contexts and adjacent operations: %s", (command, context) => {
      expect(decideBashCommand(command, context).action).toBe("block");
    });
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

  it("allows the reported printf path display beside concrete repository operations", () => {
    // Inert incident fixture: never execute these filesystem operations.
    const command = [
      "printf 'Repository: %s/ai-garmin-connect-trainer\\n' \"${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}\"",
      'repo="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/ai-garmin-connect-trainer"',
      'ls -ld "$repo"',
      "rg --files --hidden -g AGENTS.md -g README.md -g package.json -g '*server*' -g '!node_modules' -g '!.git' -g '!.next' \"$repo\" | head -n 45",
    ].join("\n");

    expect(decideBashCommand(command, roots)).toEqual({ action: "allow" });
  });

  it.each([
    "printf 'Repository: %s/another-repo\\n' \"${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}\"",
    "printf '%s\\n' \"${PIVAN_REPOSITORIES_ROOT:-${HOME}/Library/Application Support/com.pivan.app/repositories}\"",
    "printf '%s\\n' \"${PIVAN_REPOSITORIES_ROOT:-~/Library/Application Support/com.pivan.app/repositories}\"",
    "printf '%s\\n' '/Users/eyeone/Library/Application Support'",
    'printf "%s\\n" "$HOME/Library/Messages"',
    "printf %s /Users",
    "printf 'Path: /Users\\n'",
    "  printf\t'%20.10s %%\\n'\t\"$HOME\"  ",
    "printf '%s %s\\n' \"$HOME\" '/Users'; printf '%s\\n' \"${HOME}/Library\"",
    'printf \'%s\\n\' "$HOME"; ls "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/another-repo"',
    'ls "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/another-repo"; printf \'%s\\n\' "$HOME"',
  ])("allows standalone literal printf display: %s", (command) => {
    expect(decideBashCommand(command, roots)).toEqual({ action: "allow" });
  });

  it.each([
    "printf -v target '%s' \"$HOME\"",
    'printf "$FORMAT" "$HOME"',
    '"printf" \'%s\' "$HOME"',
    "command printf '%s' \"$HOME\"",
    "myprintf '%s' \"$HOME\"",
    "printf '%n' \"$HOME\"",
    "printf '%b' \"$HOME\"",
    'printf \'%s\' "$(ls "$HOME")"',
    "printf '%s' \"`ls /Users`\"",
    "printf '%s' <(ls /Users)",
    "printf '%s' \"${value:-$(ls /Users)}\"",
    "printf '%s' \"${value:=$HOME}\"",
    'printf \'%s\' "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/$UNSUPPORTED" "$HOME"',
    "printf '%s' \"$HOME\" | sh",
    "printf '%s' \"$HOME\" |\n sh",
    "true |\n printf '%s' \"$HOME\"",
    "printf '%s' \"$HOME\" > output.txt",
    "printf '%s' safe > \"$HOME/Library/Messages/out\"",
    "printf '%s' \"$HOME\" 2>&1",
    'bash -c \'printf "%s" "$HOME"\'',
    'bash -c \'\nprintf "%s" "$HOME"\n\'',
    'eval \'printf "%s" "$HOME"\'',
    "f() { printf '%s' \"$HOME\"; }",
    "(printf '%s' \"$HOME\")",
    "if true; then\nprintf '%s' \"$HOME\"; fi",
    "printf '%s' \"$HOME",
    'printf \'%s\' "$HOME""suffix"',
    "printf '%s' \"$HOME\"\\; ls scoped",
    'printf \'%s\' "$HOME\\"; ls /Users"',
    "printf '%s' /Users/eyeone/Library/*",
    "printf '%s' /Users/eyeone/Library/?",
    "printf '%s' /Users/eyeone/Library/[ab]",
    "printf '%s' \"$HOME\" &",
    "printf '%s' \"$HOME\" # unsupported comment",
    'python3 - <<\'PY\'\nprintf "%s" "/Users"\nPY',
  ])("does not exempt unsupported printf shell context: %s", (command) => {
    expect(decideBashCommand(command, roots).action).toBe("block");
  });

  it.each([
    'ls "$HOME"',
    "find /Users -name something",
    'rg --files "$HOME/Library/Application Support"',
    'grep -R -e safe "$HOME/Library/Messages"',
    'ls "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"',
    'find "$HOME/Library/Application Support/com.pivan.app/worktrees"',
    'ls "$HOME/Library/Application Support/com.pivan.app/worktrees/pivan"',
    'ls "$HOME/Library/Containers"',
    'ls "$HOME/Library/Group Containers"',
    'ls "$HOME/Library/Mobile Documents"',
    "ls /",
  ])("preserves adjacent filesystem checks: %s", (filesystemCommand) => {
    const display = "printf '%s\\n' \"$HOME\"";
    for (const separator of ["; ", "\n"]) {
      for (const command of [
        `${display}${separator}${filesystemCommand}`,
        `${filesystemCommand}${separator}${display}`,
      ]) {
        const decision = decideBashCommand(command, roots);
        expect(decision).toEqual(decideBashCommand(filesystemCommand, roots));
        expect(decision.action).toBe("block");
      }
    }
  });

  it("keeps global script-home protection even inside display text", () => {
    expect(decideBashCommand("printf 'Path.home()'", roots).action).toBe("block");
  });

  it.each([
    [
      "awk -F '|' 'tolower($3) ~ /checklist[^.]|progress|verif/ {print NR \":\" $0}' 'epics/E0005-pivan/INDEX.md' | cut -c 1-450 | head -n 55",
      "printf 'Repo root: %s/pivan\\n' \"${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}\"",
      'repo="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan"',
      "rg --files \"$repo\" -g '*checklist*' -g '*verify*' -g '*harness*' | head -n 65",
    ].join("\n"),
    [
      "awk -F '|' 'tolower($3) ~ /checklist[^.]|progress|verif/ {print NR \":\" $0}' 'epics/E0005-pivan/INDEX.md' | cut -c 1-450 | head -n 55",
      "rg --files '/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan' -g '*checklist*' -g '*verify*' -g '*harness*' | head -n 65",
    ].join("\n"),
    [
      'export PIVAN_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"',
      'repo="$PIVAN_REPOSITORIES_ROOT/pivan"',
      "printf 'Repository: %s\\n' \"$repo\"",
      'git -C "$repo" status --short --branch',
      "rg --files -g AGENTS.md -g '*installer*' -g '*pkg*' -g '*prod*' -g '*release*' -g README.md \"$repo\" | head -n 70",
    ].join("\n"),
  ])("allows the captured awk/root-binding incident as inert data: %s", (command) => {
    expect(decideBashCommand(command, roots)).toEqual({ action: "allow" });
  });

  it.each([
    "awk '$1 ~ /safe/ {print $0}' scoped.txt",
    "awk '$1!~/safe/' scoped.txt",
    "awk -F ':' 'toupper($2) ~ /SAFE/' scoped.txt",
    "awk -F \"|\" 'name ~ /safe/' scoped.txt",
    "awk '$1 ~ /a[/.]b\\/c/ {print $0}' scoped.txt",
    "head -n 3 scoped.txt | awk '$1 ~ /safe/'",
  ])("recognizes only the awk predicate operator: %s", (command) => {
    expect(decideBashCommand(command, roots)).toEqual({ action: "allow" });
    expect(extractPathCandidates("bash", { command })).not.toContain("~");
  });

  it.each([
    "awk '$1 ~ /safe/' \"$HOME\"",
    "awk '$1 ~ /safe/' \"/Users\"",
    "awk '$1 ~ /safe/ {print \"~/Library/Messages\"}' scoped.txt",
    "awk '$1 ~ /safe/ {system(\"ls /Users\")}' scoped.txt",
    "awk '$1 ~ /safe/ {print > \"/Users/eyeone/Library/Messages/out\"}' scoped.txt",
    "awk '$1 ~ /~/' scoped.txt",
    "awk '\"$1 ~ /safe/\" {print}' scoped.txt",
    "awk -v value=1 '$1 ~ /safe/' scoped.txt",
    'awk -f "$HOME/Library/program.awk" scoped.txt',
    "myawk '$1 ~ /safe/' scoped.txt",
    "awk '$1 ~ /unterminated' scoped.txt",
    "awk '$1 ~ /safe/ scoped.txt",
    "awk '$1 ~ /safe/'\"suffix\" scoped.txt",
    "awk '$1 ~ /safe/' scoped.txt > \"$HOME/Library/Messages/out\"",
    "awk '$1 ~ /safe/' \"$(ls /Users)\"",
    "awk '$1 ~ /safe/' scoped.txt; ls \"$HOME/Library\"",
    "bash -c \"awk '$1 ~ /safe/' scoped.txt\"",
  ])("retains other paths and uncertain awk contexts: %s", (command) => {
    expect(decideBashCommand(command, roots).action).toBe("block");
  });

  describe("standard repository-root binding", () => {
    const declaration =
      'export PIVAN_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"';
    const alias = 'repo="$PIVAN_REPOSITORIES_ROOT/pivan"';

    it.each([
      'ls "${PIVAN_REPOSITORIES_ROOT}/another-repo"',
      'ls -ld "$PIVAN_REPOSITORIES_ROOT/another-repo/src"',
      `${alias}; ls "$repo"`,
      `${alias}\nchild="$repo/src"\nrg --files --hidden -g '*.ts' "$child" | head -n 12`,
      `${alias}; git -C "$repo" status --porcelain`,
      `${alias}; printf '%s\\n' "$repo"`,
    ])("checks concrete root references and aliases: %s", (body) => {
      expect(decideBashCommand(`${declaration}\n${body}`, roots)).toEqual({ action: "allow" });
    });

    it("also recognizes the non-export and braced-HOME standard declaration", () => {
      const command =
        declaration.replace("export ", "").replace("$HOME", "${HOME}") +
        '\nls "$PIVAN_REPOSITORIES_ROOT/another-repo"';
      expect(decideBashCommand(command, roots)).toEqual({ action: "allow" });
    });

    it.each([
      'ls "$PIVAN_REPOSITORIES_ROOT"',
      'ls "${PIVAN_REPOSITORIES_ROOT}"',
      'parent="$PIVAN_REPOSITORIES_ROOT"; ls "$parent"',
      'ls "$PIVAN_REPOSITORIES_ROOT/../Messages"',
      'ls "$PIVAN_REPOSITORIES_ROOT/pivan/.."',
      'ls "$PIVAN_REPOSITORIES_ROOT/pivan/../../Messages"',
      'ls "$PIVAN_REPOSITORIES_ROOT/pivan/*"',
      'ls "${PIVAN_REPOSITORIES_ROOT%/*}"',
      'ls "$PIVAN_REPOSITORIES_ROOT/$OTHER"',
      'ls "${PIVAN_REPOSITORIES_ROOT:-/Users}"',
      "printf -v destination '%s' \"$PIVAN_REPOSITORIES_ROOT\"",
      "eval 'ls \"$PIVAN_REPOSITORIES_ROOT\"'",
      "bash -c 'ls \"$PIVAN_REPOSITORIES_ROOT\"'",
      "python3 -c 'import os; os.listdir(os.getenv(\"PIVAN_REPOSITORIES_ROOT\"))'",
      "env | sh",
      'ls "$(printenv PIVAN_REPOSITORIES_ROOT)"',
      'ls "`printenv PIVAN_REPOSITORIES_ROOT`"',
      "ls <(printenv PIVAN_REPOSITORIES_ROOT)",
      "ls /Users",
      'ls "$HOME/Library/Messages"',
      'ls "/Users/eyeone/Library/Containers"',
      'ls "/"',
      "ls /",
      'ls "/Users/eyeone/Library/Application Support/com.pivan.app/repositories"',
      'ls "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/.."',
      'rg --files "$PIVAN_REPOSITORIES_ROOT"',
      'rg --files --pre sh "$repo"',
      "git -C \"$repo\" -c alias.bad='!ls /Users' bad",
      'git -C "$repo" status > "$HOME/Library/Messages/out"',
      'repo="${repo%/*}"; ls "$repo"',
      'repo="$PIVAN_REPOSITORIES_ROOT/other"; ls "$repo"',
      'PIVAN_REPOSITORIES_ROOT="$repo"; ls "$repo"',
      'ls "$unknown"',
      'PATH="$repo"; ls "$repo"',
      'BASH_ENV="$repo/env.sh"; ls "$repo"',
      'GIT_CONFIG_GLOBAL="$repo/config"; git -C "$repo" status',
      'export alias="$repo"; ls "$alias"',
      'ls "$repo" && ls /Users',
      'ls "$repo"; function f() { ls /Users; }; f',
      'ls "$repo" # unsupported syntax',
      'ls "$repo"\\\n; ls /Users',
    ])("does not hide broad targets or opaque root-binding uses: %s", (body) => {
      expect(decideBashCommand(`${declaration}\n${alias}\n${body}`, roots).action).toBe("block");
    });

    it("keeps a bare or piped root declaration conservative", () => {
      expect(decideBashCommand(declaration, roots).action).toBe("block");
      expect(decideBashCommand(`${declaration} | head -n 1\n${alias}`, roots).action).toBe("block");
    });
  });

  it("allows helper commands with exact Pivan paths embedded in quoted evidence", () => {
    expect(
      decideBashCommand(
        'python3 "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/tools/pivan-harness/cli.py" kanban-transition "/Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui/T0697-ai-trace-tool-result-scroller" --phase implementation --next-action "Continue" --evidence "Task worktree ready at /Users/eyeone/Library/Application Support/com.pivan.app/worktrees/pivan/t0697-ai-trace-tool-result-scroller and primary repo /Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan"',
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
      'python3 "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/tools/pivan-harness/cli.py" kanban-transition task --evidence "Repository parent: /Users/eyeone/Library/Application Support/com.pivan.app/repositories"',
      'python3 "/Users/eyeone/Library/Application Support/com.pivan.app/repositories/pivan/tools/pivan-harness/cli.py" kanban-transition task --evidence "Worktree repo parent: /Users/eyeone/Library/Application Support/com.pivan.app/worktrees/pivan"',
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
