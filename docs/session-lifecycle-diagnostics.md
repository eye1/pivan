# UI lifetime and native worker ownership (T1118)

A missing frontend session is not evidence of worker death. Ordinary selected Resume
and Kanban Resume pass the exact saved transcript to native startup. Admission takes
nonblocking OS locks for the RPC identity, canonical transcript path, existing inode
(hard-link aliases) and applicable task identity **before spawning**. A duplicate or
unverifiable claim refuses with a visible diagnostic; it never kills the incumbent,
sends its prompt again, or changes saved task gates. Kanban no longer switches the
new process to another file after launch, which would invalidate native Resume authority.
Creator/notification distinctions and ordinary cold-start selection are unchanged.

Locks are held through actual owned-child reaping, not tab lifetime or silence. Startup
lock descriptors survive exec into the child, protecting a surviving worker if its
native parent dies. A live stream retains the native claim after registry removal until
cleanup finishes. New transcript/task claims acquired during identity observation or
explicit context change remain conservatively held through this worker's lifetime.
Lock files under the existing application-support `pi-worker-ownership` directory are
inert once all descriptors close; **do not unlink them**, since replacing a locked inode
could admit a second owner. Valid Resume becomes available after real exit/release.
This is cooperative Pivan ownership, not detection/control of arbitrary external Pi
writers or retroactive adoption of already-running older builds. No PID/name sweep,
expiry timer, global kill or restored localStorage selection is involved.

## Best-effort background policy

The main view uses Tauri's supported `backgroundThrottling: disabled` setting to avoid
discretionary inactive-view suspension/unloading. This may cost background resources;
it does not prevent every OS memory-pressure termination or establish the original
sleep/wake incident's cause. Native diagnostics record WebContent termination before
preserving Tauri's existing reload fallback. No periodic reload or wake-triggered worker
restart is added. A document can still lose its frontend projection; explicit Resume
then safely refuses an existing owner rather than claiming transparent reattachment.

## Bounded local journal

`<application-support-root>/diagnostics/lifecycle.jsonl` and
`lifecycle.previous.jsonl` retain at most two 256-KiB generations. Production uses the
existing Pivan support root; disposable development runs use their isolated support
root. Records contain schema `pivan.lifecycle.v1`, UTC time, native boot identity,
app PID, event, optional hashed RPC identity and worker PID. Files are owner-only on
creation; symlink redirection is refused, and logging failure cannot block UI/workers.
No prompts, transcripts, paths, URLs, commands, tool output or credentials are logged.

Events distinguish app startup, document load start/finish, main-window focus/destruction,
WebContent termination/reload failure, worker spawn/reap and admission refusal. Compare
boot identity across a reset: unchanged boot with new document events means the native
app survived; a new boot means native restart. Termination is logged separately from an
ordinary document load. Focus changes alone are **not** sleep/wake proof. There are no
host power notifications or frontend selection/history dumps in this journal.

For a future incident, retain these two bounded files and the operator-observed timing,
build/macOS identity and actual-versus-simulated sleep description. Use the existing
[memory diagnostic export](dev-bridge.md#production-memory-diagnostic-export) when
explicitly authorized to correlate renderer/process identity. Do not infer a leak from
short samples, automate host sleep, or manipulate an installed operator session just
to collect evidence.

## Regression boundaries

Native fixtures exercise competing and inherited claims, canonical aliases, lost-UI
Resume refusal, task admission, numeric registration rollback, switch refusal, explicit
close/reaping and unrelated-worker survival. Connected ordinary/Kanban workflows prove
no history replay or prompt after native refusal, unchanged saved gates, and exact-file
startup readiness before continuing an eligible stopped session. Disposable UI smoke
supplies actual transport/rendering evidence; neither it nor renderer suspension is a
claim of reproduced physical sleep or production-provider behavior.
