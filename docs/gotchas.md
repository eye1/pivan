# RepoHub GUI — Gotchas & Emergency Fixes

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

## Input typing freezes / action storm

**Symptom:** Short UI freezes while typing or while task files are changing; state log shows repeated file-watcher, cockpit refresh, or git status actions.

**Quick scan:**
```bash
python3 - <<'PY'
import collections, json, pathlib
files = sorted(pathlib.Path('.repohub-gui-state-log').glob('*.jsonl'), key=lambda p: p.stat().st_mtime)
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

**Threshold:** Hundreds of `harness/refreshLiveCockpitContentForTouchedFiles`, `harness/refreshCockpitIfTouched`, or `git/loadAllStatus` entries during ordinary typing is a regression. Expected behavior is: live cockpit refresh dispatches only for the active checklist/trace/plan paths, and GUI autosave marks a file as recently saved before writing so watcher downstream refreshes cannot race the save marker.

**Fix pattern:** pre-filter event routes before dispatching async thunks; do not dispatch a thunk that will immediately no-op after emitting pending/fulfilled actions. For autosave watcher races, mark the path before `writeWorkspaceFile()` and clear the marker on write failure.

**Dev memory profiling:** dev builds include React/Vite dev overhead and the Redux action log by default. For memory profiling that should approximate production more closely, launch dev with action logging disabled at store creation:

```bash
VITE_REPOHUB_STATE_LOG_DEFAULT=off KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

Runtime overrides still work after restart: `localStorage.setItem("repohub-gui.state-log", "force-on")` or `"force-off"`.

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

**One instance:** Only kill the specific `tauri dev` instance. Never `pkill -f repohub-gui` — it kills production builds too. `launch-dev.sh` prints the temp config path and ports for the instance.
```bash
pkill -f "/tmp/repohub-gui-tauri-dev-<instance>.json" 2>/dev/null
lsof -ti:<vite-port> | xargs kill -9
# Then start:
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

**Accumulated stale smoke/dev servers:** Review the process audit before cleanup. The helper groups RepoHub GUI npm/Vite/esbuild/Tauri dev processes by process group, preserves production app processes, IDE/Tailwind language servers, current-task/locked/non-closed task groups, and refuses ambiguous groups. Cleanup requires an explicit execute flag and never uses broad `pkill -f repohub-gui` patterns.
```bash
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry-run kill plan
node scripts/dev_process_audit.mjs cleanup --execute # TERM classified stale PIDs only
```

After process cleanup, use `repos/repohub-gui/scripts/task_worktree.sh --list-leftovers` from the harness root to inspect stale no-`.git` worktree directories before any `--delete-leftovers` run.

## Production app launch

**Current path:** install/sign to the stable local app path, then launch through the repo helper:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  REPOHUB_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
./launch-prod.sh
```

For Screen Recording/TCC prompt confusion, inspect the active production identity before asking the operator to re-add the app:

```bash
scripts/prod_app_identity.sh
```

**Historical note:** Older macOS 26 / `tao` builds crashed with SIGABRT when opening the `.app` or bundled binary because `did_finish_launching` panicked on an `AEOpenDocuments` Apple Event. That workaround is stale as of 2026-06-02: the bundled binary can be launched safely through `./launch-prod.sh`. Avoid LaunchServices `open` for screenshot smoke because it does not preserve the same environment/capture behavior; target-bundle or raw-binary fallback remains available for emergency debugging, but it is not the preferred stable Screen Recording/TCC path.
