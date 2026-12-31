# Parser-backed tool boundary

The default guard parses shell operands and denies protected locations, broad
recursive scans and [moves in shared primary clones](#shared-primary-checkouts). Targeted non-protected app data, bundled skills and other
paths need no root-allow-list exception. A session may explicitly opt into **shadow**
comparison or **strict** permitted-only checks. There is no AI verdict, usage-derived
permission, persistent global setting, or automatic strict fallback. This is a
bounded check of explicit tool targets, **not an OS sandbox**.

## Modes and session ownership

Native `SessionToolBoundaryGuard` creates an independent enabled/baseline config
for every Start/Resume. Its atomic publication owns both enabled state and mode.
The existing checkbox changes enabled state only and preserves that session's mode.
No choice carries into another session or a new worker.

The existing targeted native setter accepts an optional internal `mode` argument:

```ts
invoke("set_tool_boundary_guard_enabled", {
  sessionId: exactLiveRpcId,
  enabled: true,
  mode: "shadow", // "baseline" | "shadow" | "strict"
});
```

This is an explicit developer/native integration opt-in, not a new UI workflow or
permission for an agent to change another session. Use the same exact target and
`mode: "baseline"` for explicit rollback. Existing off remains independent and
never grants filesystem or other action authority. Installation/operator-app restart
and real task/worker/safety controls remain separately authorized.

- **Baseline:** parser-backed deny-only policy below, checked at the async tool hook
  and again against the actual post-hook Bash cwd before execution.
- **Shadow:** baseline enforcement; strict decisions are advisory. At most 500
  comparisons per session, with bounded aggregate reason/matrix entries in local
  Pi history. No raw command/input/environment is added by comparison reporting.
  Parser loading/limit errors or comparison overhead above 250ms stop comparison
  only, never protection. Existing origin diagnostics are unchanged.
- **Strict:** supported/permitted decisions only, plus independent baseline denials. Unknown, parser/config/context errors and forbidden targets deny. A
  malformed/missing config cannot silently downgrade an already-strict instance.
  Unknown mode/config cannot turn protection off. A real explicit valid baseline
  update is required to revert; neither a failed check nor baseline allow is fallback.

Pivan's [`web_search`](claude-code-subscription.md#web-search) tool takes no path
and is permitted by name in all three modes. Other unlisted tools are still
refused in strict.

## Actual execution binding

`pivanBoundaryRuntime.mjs` installs the guard and the existing log-origin Bash
delegate together, passing an explicit closure rather than trusting a global/event
registration flag. The async operations gate receives the command/cwd/env **after**
the delegate's spawn hook and **before** the local shell executes. An absent delegate
cannot obtain strict authorization from the standalone guard.

Native owns the complete generated `BASH_ENV` script. A companion
`pivan-bash-startup-v1` manifest binds its exact bytes, declared PATH prepend,
Python adapter and literal Pivan exports. Late updates republish the pair; a
mismatched, missing, redirected, malformed or oversized pair is unknown. The
manifest is a same-user native provenance contract, not cryptographic authentication
against a malicious OS account. Hashing alone does not prove script semantics.

The generated script does not change cwd. On the first load of a context file it
exports or clears routing variables and derives current source facts. Nested Bash
loads of the same file preserve the caller’s routing, including overrides and
unsets. Changing the task path in a nested shell does not re-derive its inherited
source facts. A different file, or no inherited `PIVAN_LOADED_SHELL_CONTEXT`
marker, gets a full load. Native Pi launch and the top-level Bash delegate clear
that marker, so each new tool call sees current context even when the file is
rewritten in place. The dependency adapters and origin capture still run on nested
loads; an existing Git adapter entry is not prepended again.

The guard models the full load’s fixed PATH adjustment and literal exports without
executing the script. It treats an unexpected matching marker as unknown rather
than assuming a full load. Native-owned Python helpers use `-I -B`, preserving
late source exports while avoiding project/PYTHONPATH imports. Dynamic source
aliases remain **unbound** for authorization; a later origin receipt is diagnostic,
not retrospective permission.

Only the fixed system `/bin/bash` execution contract is supported. Custom shells,
configured user prefixes, exported shell functions, effect-changing shell options
and loader variables are unknown. The observer's exact compiled preamble is trusted
native code, not a blanket exemption for user scripts. Unknown syntax is never run
as part of classification. No `eval`, shell expansion, executable probe or startup
execution is used to validate a candidate.

## Finite support table

This table and the following support restrictions apply to **strict** only.

Static quoting/concatenation and quoted, explicitly known literal bindings are
supported. Unbound literals are context-unknown, not evidence of unsupported Bash
grammar. Simple lists/pipelines require every member to be analyzed; no supported
prefix authorizes unsupported siblings. Only successful `cd -P` through `&&` can
propagate cwd; logical/default cd, conditional alternatives and pipeline cwd changes
are unknown.

| Family         | Exact narrow subset                                                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pwd`          | No arguments or `-P`                                                                                                                                                                                     |
| `printf`       | Static display format with literal text, `%%`, `%s`, and newline/tab/carriage-return/backslash escapes; static data; no `-v`, `%b`, `%n`                                                                 |
| `cd`           | `-P` and one static existing directory; no CDPATH                                                                                                                                                        |
| `ls`           | Individual `-a -A -l -d -1 -h`, `--`, explicit/default cwd operands; no recursive/follow flags                                                                                                           |
| `grep`         | Nonrecursive individual `-n -i -F -v -c -l`, `-e`, `--`; no pattern/config files or recursive/follow options                                                                                             |
| `head`, `tail` | Separate `-n`/`-c` plus unsigned at most eight-digit count, `--`, file/stdin operands; no follow                                                                                                         |
| `wc`           | Individual `-l -w -c -m`, `--`, file/stdin operands                                                                                                                                                      |
| `rg`           | Requires `--no-config --no-ignore`; `-n -i -F -l --hidden -e`, `--color never`, separate bounded `--max-count`/`--max-columns`                                                                           |
| `find`         | Optional initial `-P`; explicit/default roots; `-maxdepth/-mindepth` unsigned counts, `-type f/d/l`, static `-name/-path`, `-print`                                                                      |
| `git`          | Ordered separate `-C`; status `--short/--porcelain=v1/--untracked-files=no`; diff `--stat/--name-only/--no-ext-diff/--no-textconv`; literal `--` paths; independently audited executable/config required |

Unlisted/combined/attached options remain unknown. So do redirections, arbitrary
programs/wrappers/interpreters, assignments, arithmetic, background jobs,
subshells/groups/loops/functions, dynamic parameters, command/process substitution,
unquoted globs/brace expansion and heredocs. `find` execution/deletion/output actions
are not passive flags. Git revisions, pathspec magic, aliases/config/pagers/hooks,
external diff/textconv and ambient effect-changing inputs are not implicitly trusted.

Permission is **not by basename**. Runtime checks fixed root-owned canonical system
utility identities and actual effective PATH resolution; shadows and empty/relative
PATH entries do not confer trust. The native adapter currently provides neither a
Git configuration audit nor a non-system `rg` identity, so those unbound live forms
remain unknown despite structural semantic support. Do not expand the envelope to
make historical unknown rates look better.

## Filesystem and structured tools

Baseline compares canonical path components, including physical symlink/parent
semantics and missing target suffixes. Its protected-home table has one owner in
`toolBoundaryProtected.ts`:

- Home `Desktop`, `Documents`, `Downloads`, `Pictures`, `Movies`, `Music`.
- Home `Library`: Mail, Messages, Safari, Cookies, Calendars, Containers, Group
  Containers, Mobile Documents, Photos, HomeKit, Suggestions, Accounts,
  IdentityServices, Metadata/CoreSpotlight and CloudStorage.
- Home `Library/Application Support`: AddressBook, CallHistoryDB,
  CallHistoryTransactions, com.apple.TCC, MobileSync, Knowledge and FileProvider.
- Other users' `/Users/<other>` homes and children of `/Volumes`.

Any access to those locations is denied. This home's protected and broad
folders match in any letter case, for Bash and file tools. Other homes and
volumes match as written, so web paths such as `/users/<name>` pass. Targeted access to `/`, `/Users`, home,
home Library and home Application Support is allowed, but recursive traversal or
glob fan-out from those broad parents is denied. Traversal families include find,
rg (unless `--max-depth 1`), recursive grep/ls, du, tree, mdfind, fd and recursive
copy/rsync sources. Ordinary targeted Logs, app support, `.pi`, workspace and source
paths are not protected merely because they are outside selected roots.

Strict independently retains canonical containment in exact selected roots. Broad
or redirected root configurations cannot authorize private parents; unresolved
observations stay unknown. Missing reads, broken links and observation errors do
not become strict permission.

Missing write targets resolve the nearest existing ancestor and validate unresolved
suffix components without creating anything. Shell operands preserve actual physical
symlink/parent semantics. Pinned structured read/edit/write/ls path fields instead
mirror Pi's Unicode-space/@/tilde and lexical dot normalization before canonical
checks. Unsupported file URLs and unresolved read fallback paths are unknown;
document/edit content is never parsed as shell. Other tool schemas gain no authority.
Baseline checks only those tools' path fields (grep/find broad roots also deny),
never document/edit contents or search-pattern fields.

### Baseline operand roles

The full shell tree is visited, including nested substitutions, functions, lists and
pipelines. File operands, path-option values, redirects, cd/pushd targets and literal
assignments subsequently used as operands are checked. Unknown commands contribute
static non-option words that look like paths. Known attached path options also count.

Grep/rg patterns, git revisions, printf/echo arguments and trace `--bullet`/`--note`
values are data, not paths. Tilde matters only at the start of a path word. Shell
substitutions within otherwise data-bearing words are still checked.

`toolBoundaryWords.ts` resolves words as Bash would, before these roles apply.
A `for` loop over a written-out list checks its body per item. Brace results and
loop passes share one work limit per command, counted by text length. Past it, a
brace word counts as a wildcard and a loop body is checked once, with the loop
variable unknown.

Heredoc/herestring bodies are shell data, not file operands. Text passed to an
interpreter on standard input is still checked, so write such text with the write
tool or `cat`. Opaque interpreter input
(Python, Node, Ruby, Perl, osascript, awk and sed programs) is separately scanned for
literal protected paths and home-API markers followed by a protected suffix.
`Path.home()` alone is benign. Bash/sh `-c` strings are parsed recursively, bounded
to eight nested shells. A protected literal inside an interpreter heredoc still
denies; arbitrary non-shell programs are not executed or semantically interpreted.

Baseline resolves quoting (including `$'…'`), brace lists and ranges, leading
`~`, `~+` or `~name`, HOME, a known `$PWD` and literal Pivan variables, including
`${NAME:-default}`. A wildcard before `..` is also checked as a folder name.
Other unresolved operands allow unless their text reveals a protected target. No
command is executed to discover bindings. Baseline allowance never grants strict
permission.

Known limits: `[ … ]` and `[[ … ]]` tests, arrays, `eval`, command output used as a
path, lists piped to another program, wildcard list items used through a loop
variable, variable operators other than `:-`, commands the parser cannot read
(plain-text search only) or splits differently from Bash, and other users' homes
or volumes in different letter case.

These are check-time observations. Files, parents, executables and config can race;
hard links and indirect utility/runtime reads are not exhaustively confined. The
inspected native child path uses ordinary spawning, not a confinement wrapper.
Do not describe parser acceptance, a trusted generator or an app signature as
filesystem isolation, an entitlement audit, or universal subprocess safety.

### Shared primary checkouts

`primary-checkout-move` refuses these Git subcommands in Bash when their resolved
repository is below the managed repositories root, not the task worktree root:
`checkout`, `switch`, `reset`, `rebase`, `merge`, `pull`, `cherry-pick`, `revert`,
`am`, `bisect`, `stash`, `restore`, `clean`. It uses the command's cwd, ordered
`-C` and explicit `--git-dir`/`--work-tree` paths when those are known. `fetch` and
read-only Git remain allowed by baseline. In shadow and strict modes the same
baseline denial still applies; strict permission remains independent.

Read the base without checking it out (`git show 'origin/<base>:<path>'`,
`git ls-tree -r 'origin/<base>'`, `git grep '<pattern>' 'origin/<base>'`). Edit in
a task worktree. If the primary is already off-base, the operator inspects
`git status` in Terminal before switching back. Managed primary sync is not an
agent Bash checkout. Dynamic or unresolved targets do not trigger this rule;
it prevents accidents, not arbitrary execution or bypasses.

## Parser delivery and bounds

MIT upstream `web-tree-sitter@0.27.3` plus `tree-sitter-bash@0.25.1` are exact-locked
runtime dependencies. The official Bash grammar supplies WASM; no native grammar
binding or global installation is needed for classification. Build preparation checks
versions and actual runtime/grammar ABI loading. Test-only dev pins support clean
Vitest jobs; production loading uses only the native-selected bundled dependency
root, never a source-tree/global fallback. Missing/incompatible assets trigger
baseline literal fallback and remain strict-unknown.

Limits: 64KiB input, 4,096 tree nodes, depth 64 and a cooperative 25ms parser progress
deadline. Every tree is freed. Parser failure, cancellation or limits use a notified
baseline literal fallback: only protected literals or broad traversal patterns deny,
never a bare tilde or home-discovery API. Reasons are `protected-location`,
`broad-scan` and `fallback-protected-literal`, with redacted location labels and a
targeted-path alternative. Strict remains closed on unknown. Parsing newer Bash
grammar does not authorize newer strict syntax:
only the independently tested Bash-3.2-compatible subset above is supported.

## Source-dev nonvisual smoke

Use a fresh disposable fixture and evidence report. The native materialization test
can export actual generated assets/startup/mode snapshots:

```sh
/bin/bash scripts/local-full-ci.sh --focused -- /bin/bash -ec '
  . scripts/cargo_worktree.sh
  pivan_cargo_admit "$(command -v python3)" "$(pwd -P)"
  export PIVAN_BOUNDARY_SMOKE_EXPORT="$1"
  cargo test --manifest-path src-tauri/Cargo.toml --lib materialize_pivan_tool_boundary_guard_writes_packaged_source -- --test-threads=1
' bash /absolute/fresh/disposable-fixture
node scripts/smoke-tool-boundary.mjs /absolute/fresh/disposable-fixture /absolute/new/evidence.json
```

Pass resolved paths as argv: focused mode intentionally scrubs inherited task routing.
The export uses the selected development interpreter; the nightly fixture passes the
runner's Python rather than relying on an installed Pivan runtime.
The smoke loads native-materialized siblings outside source node_modules into the
pinned real SDK, exercises registered hooks and actual benign Bash, reviews bounded
shadow aggregates, then verifies strict/error/refusal/off/warming/explicit rollback.
It does not contact a provider, create a real task worker, or launch/restart the
operator app. Keep live shadow within the task's three-session/500-call authorization.
`scripts/check-tool-boundary-roots.mjs <fresh-native-export> <new-report>` separately
exercises inert structural data, protected/broad paths, broken protected symlinks,
and strict's independent root/ambient checks without executing Bash or enabling
shadow comparison. This does not consume or extend the bounded live-shadow workload.
Screenshot: not applicable—nonvisual runtime behavior; retain actual logs/hashes,
limits and failures. This layer does not certify an installed app or GUI presentation.
