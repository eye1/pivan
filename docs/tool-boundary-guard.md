<a id="parser-backed-tool-boundary-t1518"></a>

# Parser-backed tool boundary

The default guard parses shell operands and denies protected locations and broad
recursive scans only. Targeted non-protected app data, bundled skills and other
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
- **Strict:** supported/permitted decisions only, plus independent baseline
  protected-location and broad-scan denials. Unknown, parser/config/context errors and forbidden targets deny. A
  malformed/missing config cannot silently downgrade an already-strict instance.
  Unknown mode/config cannot turn protection off. A real explicit valid baseline
  update is required to revert; neither a failed check nor baseline allow is fallback.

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

The audited generator does not change cwd. Its fixed PATH adjustment and literal
exports can be modeled without executing it. Native-owned Python helpers use
`-I -B`, preserving late source exports while avoiding project/PYTHONPATH imports.
Dynamic source aliases remain **unbound** for authorization; a later origin receipt
is diagnostic, not retrospective permission. Existing startup still executes normally.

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

| Family           | Exact narrow subset                                                                                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate_image` | Structured `path` checked as a write; MIME-corrected and numbered outputs stay in that parent, with exclusive creation                                                                                   |
| `pwd`            | No arguments or `-P`                                                                                                                                                                                     |
| `printf`         | Static display format with literal text, `%%`, `%s`, and newline/tab/carriage-return/backslash escapes; static data; no `-v`, `%b`, `%n`                                                                 |
| `cd`             | `-P` and one static existing directory; no CDPATH                                                                                                                                                        |
| `ls`             | Individual `-a -A -l -d -1 -h`, `--`, explicit/default cwd operands; no recursive/follow flags                                                                                                           |
| `grep`           | Nonrecursive individual `-n -i -F -v -c -l`, `-e`, `--`; no pattern/config files or recursive/follow options                                                                                             |
| `head`, `tail`   | Separate `-n`/`-c` plus unsigned at most eight-digit count, `--`, file/stdin operands; no follow                                                                                                         |
| `wc`             | Individual `-l -w -c -m`, `--`, file/stdin operands                                                                                                                                                      |
| `rg`             | Requires `--no-config --no-ignore`; `-n -i -F -l --hidden -e`, `--color never`, separate bounded `--max-count`/`--max-columns`                                                                           |
| `find`           | Optional initial `-P`; explicit/default roots; `-maxdepth/-mindepth` unsigned counts, `-type f/d/l`, static `-name/-path`, `-print`                                                                      |
| `git`            | Ordered separate `-C`; status `--short/--porcelain=v1/--untracked-files=no`; diff `--stat/--name-only/--no-ext-diff/--no-textconv`; literal `--` paths; independently audited executable/config required |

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

Any access to those locations is denied. Targeted access to `/`, `/Users`, home,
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
checks. The Pivan `generate_image.path` field uses the same normalization and is
checked as a write in baseline and strict modes before any generation request.
Its derived output names remain in the checked parent and never overwrite files.
Unsupported file URLs and unresolved read fallback paths are unknown;
document/edit content is never parsed as shell. Other tool schemas gain no authority.
Baseline checks only those tools' path fields (grep/find broad roots also deny),
never document/edit contents or search-pattern fields.

<a id="legacy-trace-data-and-bundled-guidance-lookup-t0214"></a>

### Baseline operand roles

The full shell tree is visited, including nested substitutions, functions, lists and
pipelines. File operands, path-option values, redirects, cd/pushd targets and literal
assignments subsequently used as operands are checked. Unknown commands contribute
static non-option words that look like paths. Known attached path options also count.

Grep/rg patterns, git revisions, printf/echo arguments and trace `--bullet`/`--note`
values are data, not paths. Tilde matters only at the start of a path word. Shell
substitutions within otherwise data-bearing words are still checked.

<a id="literal-trace-stdin-body-t0219"></a>

Heredoc/herestring bodies are shell data, not file operands. Opaque interpreter input
(Python, Node, Ruby, Perl, osascript, awk and sed programs) is separately scanned for
literal protected paths and home-API markers followed by a protected suffix.
`Path.home()` alone is benign. Bash/sh `-c` strings are parsed recursively, bounded
to eight nested shells. A protected literal inside an interpreter heredoc still
denies; arbitrary non-shell programs are not executed or semantically interpreted.

Baseline expands leading tilde, HOME forms and context-bound literal Pivan variables;
`${VAR:-default}` selects a bound nonempty value or its default. Other unresolved
operands allow unless their literal text reveals a protected target. No command is
executed to discover bindings. Strict's independent syntax/context/executable rules
still apply: baseline allowance never grants strict permission.

These are check-time observations. Files, parents, executables and config can race;
hard links and indirect utility/runtime reads are not exhaustively confined. The
inspected native child path uses ordinary spawning, not a confinement wrapper.
Do not describe parser acceptance, a trusted generator or an app signature as
filesystem isolation, an entitlement audit, or universal subprocess safety.

## Parser delivery and bounds

MIT upstream `web-tree-sitter@0.27.1` plus `tree-sitter-bash@0.25.1` are exact-locked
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

## Local historical replay

Prepare checkout dependencies, then provide an **explicit local manifest**:

```sh
node scripts/replay-tool-boundary.mjs --manifest /absolute/local/input.json --output /absolute/new/report.json
```

The manifest declares one exact `sourceRoot`, basename-only JSONL `sources` with
`sample`/`holdout` partitions, `baselineVersion`, `proposedVersion`, and optional
`maxCalls`. Optional per-source `byteLimit` freezes a metadata-selected read prefix
before loading bodies (at most 8MiB). Optional `baselineRoots` requires explicit context provenance:
`recorded-contemporaneous` or `declared-reconstruction-not-contemporaneous`.
Never invent contemporaneous roots from today's configuration. The general replay uses the offline
legacy comparator versus strict, not frozen historical bytes: label newly produced
reports with the actual source revision/behavior. Historical reports are unchanged. Missing baseline
inputs are reported unreplayable; a declared reconstruction is conditional only.

Inventory metadata before bodies and record window/caps/exclusions. Hard maxima are
50 sessions, 10,000 filesystem calls, 8MiB/source, 64MiB total and 512KiB/line.
Readers are streaming, read-only, no-follow/nonblocking regular-file opens. Malformed,
oversized, truncated, duplicate, capped and unreadable inputs are counted explicitly.
Counting is physical assistant calls, deduplicated per-source IDs—not an implied
active-branch history. Each call has one primary family bucket; multi-command calls
do not inflate the rate denominator.

No historical command executes. Header cwd is only a session fact; today's files,
executables, environment or symlinks never become historical proof. Missing per-call
context remains unknown even for supported syntax. Reports contain aggregate counts,
rates, reasons and legacy/new matrices, not input bodies, prompts, environment dumps,
source paths or raw call IDs. The CLI separately retains a private local
`.correlations.jsonl` sidecar with source indices, physical lines, call IDs and
read-prefix hashes—never command bodies—so aggregate decisions can be inspected
without publishing identities. Keep that sidecar and manifests/derived sensitive material local and
ignored. Commit sanitized synthetic goldens, never transcript corpora. Differences
without adjudication are not false-positive/false-negative rates or safety evidence.

For a frozen blocked-call index, supply `blockedCallIndexFile` instead of `sources`,
plus explicit `cwd`, `baselineRoots.home`, versions and
`baselineContextProvenance: "declared-reconstruction-not-contemporaneous"`.
Index rows contain basename-only `session`, result `timestamp` and `tool` fields;
co-timestamped results match in recorded order. This mode compares the offline old
guard to the deny-only baseline, without observing current target files. Its bounds
are 10,000 indexed calls, 512 exact indexed sources, 128MiB/source, 3GiB total and
512KiB/line. Source sizes freeze each read prefix. It reports category aggregates,
remaining index/reason/redacted-label entries and first/warm decision latency, never
bodies. Unmatched calls and excluded lines are explicit; a replay gate requires
complete indexed matching and review, not a favorable aggregate alone.

## Source-dev nonvisual smoke

After replay review, use a fresh disposable fixture and evidence report. The native
materialization test can export actual generated assets/startup/mode snapshots:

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
