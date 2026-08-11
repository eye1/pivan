# Pivan — Gotchas & Emergency Fixes

Quick-reference for diagnosing common GUI issues. Read this when the app breaks silently (blank window, blinking UI, unexplained restarts) and the dev log shows no errors.

## Blank window / app doesn't render

**Symptom:** App window is empty white/blank. No errors in dev log. Vite serves HTML fine.

**Cause:** Vite cached a broken module graph (usually from importing a file before it existed on disk).

**Fix:**

```bash
rm -rf node_modules/.vite
```

Then kill + restart `npx tauri dev`.

## Vite HMR storm — UI blinking / sluggish

**Symptom:** File tree blinks, hover lags, task view flickers. Vite log shows repeating `hmr update` for the same files every second.

**Cause:** Vite's watcher detects its own cache writes as file changes — feedback loop. Triggered by a module-graph corruption (see above).

**Fix:** Same as blank window — delete `.vite` cache and restart.

## Local-full root isolation from GUI Pi sessions

**Symptom:** `npm run ci:local-full` appears to fail in Rust temp-workspace tests only when launched from a GUI Pi session with `PIVAN_WORKSPACE_ROOT`, `PIVAN_REPOSITORIES_ROOT`, or `PIVAN_WORKTREE_ROOT` exported.

**Current contract:** The canonical command is still `npm run ci:local-full`. `scripts/local-full-ci.sh` fixes the repository root first, then unsets the Pi RPC/Pivan shell-context variables (`PIVAN_WORKSPACE_ROOT`, `PIVAN_REPOSITORIES_ROOT`, `PIVAN_WORKTREE_ROOT`, and `BASH_ENV`) for the validation profile so checks do not inspect or depend on the operator's live workspace/repository/worktree roots.

**Fix pattern:** Do not document a caller-side `env -u PIVAN_WORKSPACE_ROOT -u PIVAN_REPOSITORIES_ROOT -u PIVAN_WORKTREE_ROOT npm run ci:local-full` wrapper as the normal path. Treat manual unsetting only as a diagnostic comparison. First confirm the branch includes T690-era local-full sanitation and rerun the targeted failing test under task-local sentinel roots; if the canonical command still fails from current source, fix the local-full/test/root-resolution owner instead of requiring every caller to scrub their environment.

## Input typing freezes / action storm

**Symptom:** Short UI freezes while typing or while task files are changing; state log shows repeated file-watcher, cockpit refresh, or git status actions.

**Quick scan:**

```bash
python3 - <<'PY'
import collections, json, pathlib
files = sorted(pathlib.Path('.pivan-state-log').glob('*.jsonl'), key=lambda p: p.stat().st_mtime)
path = files[-1]
counts = collections.Counter()
for line in path.open():
    obj = json.loads(line)
    counts[obj.get('type', '?')] += 1
print(path)
for action, count in counts.most_common(15):
    print(f'{action}\t{count}')
PY
```

**Threshold:** Hundreds of `harness/refreshLiveCockpitContentForTouchedFiles`, `harness/refreshCockpitIfTouched`, or `git/loadAllStatus` entries during ordinary typing is a regression. Expected behavior is: live cockpit refresh dispatches only for the active checklist/trace/friction/plan paths, and GUI autosave marks a file as recently saved before writing so watcher downstream refreshes cannot race the save marker.

**Fix pattern:** pre-filter event routes before dispatching async thunks; do not dispatch a thunk that will immediately no-op after emitting pending/fulfilled actions. For autosave watcher races, mark the path before `writeWorkspaceFile()` and clear the marker on write failure.

**Dev memory profiling:** dev builds include React/Vite dev overhead and the Redux action log by default. For memory profiling that should approximate production more closely, launch dev with action logging disabled at store creation:

```bash
VITE_PIVAN_STATE_LOG_DEFAULT=off PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
```

Runtime overrides still work after restart: `localStorage.setItem("pivan.state-log", "force-on")` or `"force-off"`.

## Pi activity feed fights manual scroll-away

**Symptom:** The Pi RPC activity feed keeps snapping to the newest output when the user scrolls slightly upward near the bottom.

**Fix pattern:** Treat upward user scroll as an immediate opt-out from follow-latest even when still near the bottom. Re-enable follow only when the user scrolls back to the actual bottom. Programmatic auto-scroll should be distinguished from user scroll events.

## Editor cursor jumps to top on every keystroke

**Symptom:** Typing in a `.ts`/`.js` file, cursor immediately jumps to top of file.

**Root cause chain:**

1. Autosave calls `tabContentSaved` reducer which updates `tab.content`
2. `TabEditorPane` has a `useEffect([tab.content, tab.isDirty, tab.isReadOnly])` that calls `editorRef.current?.setValue(tab.content)` — even when the editor already has that content
3. `setValue()` replaces all content, resetting cursor to 0

**Fix pattern** (applied in T097):

- **Reducer:** `tabContentSaved` must NOT touch `tab.content` — only update `savedContent` and `isDirty`. The content is already in memory.
- **Effect:** Only depend on `[tab.content]` — `isDirty` transitions are noise.
- **Guard:** Compare a cached ref (`editorContentRef`) before calling `setValue()` — skip if content matches.
- **Debounce:** 750ms autosave (was 350ms) for smoother typing.

## Editor has blank scroll space at bottom

**Symptom:** Can scroll past end of file, showing empty lines below content.

**Fix:** Add `scrollBeyondLastLine: false` to Monaco editor options in all Editor components.

## pi RPC context bar / cost never updates

**Root cause:** pi's `get_state` RPC response does NOT include `tokensUsed`, `contextWindow`, or `cost`. Use `get_session_stats` instead — it returns `contextUsage.percent` and `cost`.

## pi `/resume` shows no sessions

**Root cause:** pi stores session `.jsonl` files inside workspace-named **subdirectories** under `~/.pi/agent/sessions/`. The `list_sessions_json()` function must recurse into subdirectories, not just scan the top level.

## App restart — isolated dev process / stale port cleanup

**One instance:** Only kill the specific `tauri dev` instance. Never use a broad product-name `pkill` — it can kill production builds too. `launch-dev.sh` prints the temp config path and ports for the instance.

```bash
pkill -f "/tmp/pivan-tauri-dev-<instance>.json" 2>/dev/null
lsof -ti:<vite-port> | xargs kill -9
# Then start:
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
```

**Accumulated stale smoke/dev servers:** Review the process audit before cleanup. The helper groups Pivan npm/Vite/esbuild/Tauri dev processes by process group, preserves production app processes, IDE/Tailwind language servers, current-task/locked/non-closed task groups, and refuses ambiguous groups. Cleanup requires an explicit execute flag and never uses broad repository-name `pkill` patterns.

```bash
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry-run kill plan
node scripts/dev_process_audit.mjs cleanup --execute # TERM classified stale PIDs only
```

After process cleanup, use `pivan-harness worktree-audit` for canonical worktrees and `pivan-harness worktree-audit --migration-plan` for any residual legacy root. Use `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/repohub-gui/scripts/task_worktree.sh --list-leftovers` only for bounded repo-local no-`.git` direct-child inspection; unregistered or ambiguous entries require explicit review before deletion.

## Production app launch

**Current path:** install/sign to the stable local app path, then launch through the repo helper:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
scripts/prod_app_identity.sh --app "$HOME/Applications/Pivan.app"
open "$HOME/Applications/Pivan.app"
```

For Screen Recording/TCC prompt confusion, inspect the active production identity before asking the operator to re-add the app:

```bash
scripts/prod_app_identity.sh --app "$HOME/Applications/Pivan.app"
```
