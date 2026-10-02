# Live tmp log tabs (T1115)

Click a literal workspace `tmp/**/*.log` reference in a Bash command or ordinary
textual tool output to open a read-only live log tab. Commands can still be running.
Links are ordinary keyboard-focusable buttons; the original text remains selectable
and copyable. Receiving output never opens or focuses a tab.

The viewer refreshes once per second **after the previous read finishes**, only while
its pane is mounted as the active editor view. An occluded/background app window
still refreshes that pane without taking focus; inactive tabs suspend by unmounting. It starts at the newest retained content.
Scrolling upward pauses following, not reading; **Follow** resumes tail scrolling.
Pause/Follow does not move horizontal or surrounding scroll. Tail eviction adjusts
paused vertical position where retained lines permit; evicted history is unavailable.
Leaving the pane, closing the tab or changing workspace disposes its refresh loop and
rejects late results. Reopening starts a fresh view.

## Bounds and safety

Each native read seeks to at most the last **128 KiB**, including huge single lines;
the viewer further retains at most **1000 lines**. An omission notice means older
content was discarded, not paginated. Empty files remain live. Missing/deleted files
wait for creation; inaccessible/binary files show unavailable and retry. Replacement
(inode change) and observed truncation reset the retained snapshot. No content is
saved to tabs, transcripts, telemetry, or disk by the viewer.

Native access independently checks the expected currently selected workspace, `.log`
extension, lexical tmp boundary and regular-file descriptor. Every path component
is opened descriptor-relative with no symlink following; even internal symlinks and
source-worktree scratch aliases are rejected. Nonblocking opens prevent FIFO-open
hangs before file-kind rejection. The selection mutex spans the bounded read.
Errors do not copy log content into diagnostics. The additive command and its
`expected_workspace`, `path` arguments are pinned in `src-tauri/command-contract.json`;
all predecessor command names, relative registration order and arguments are unchanged.
Ordinary preview's 2 MiB cap and workspace watcher/git-sync rules are unchanged.

## Recognition limits

Literal absolute paths are supported, including quoted spaces, redirects, tee and
literal assignment values. Variables, shell expansion, traversal, globs, unfinished
quotes and ambiguous streamed words stay inert. A partial streamed token needs a
word delimiter before it becomes actionable. Relative `tmp/...` references require
proven cwd equal to the workspace with no `cd`; current activity DTOs provide no cwd,
so shared UI callers deliberately leave relative paths inert rather than guessing.
Read/write/edit previews and generic Markdown links keep their existing behavior.

## Ownership and evidence

- Session interaction owns pure span recognition and rendering; its optional app
  connection routes explicit gestures through `editor/commands.openLiveLog`.
- Redux owns only workspace-qualified tab identity. Editor owns snapshot/read/follow
  lifetime locally; no writable document buffer or broad watcher subscription.
- `services/workspace.readWorkspaceLogTail` and async native transport expose the
  domain snapshot contract. `workspace_ops/live_logs.rs` owns descriptor IO, while
  `pivan-domain/workspace/live_logs.rs` owns lexical policy and hard byte bounds.
- Regression suites: `liveLogReferences`, `liveLogNavigation`, `LiveLogPane` and native
  `workspace_ops::live_log_tests`. Existing Session tails, editor autosave/refresh and
  watcher suites protect neighboring behavior. Isolated app smoke separately proves
  real filesystem growth and native reads; injected session facts are fixture input,
  not proof of provider execution or native keyboard accessibility certification.
