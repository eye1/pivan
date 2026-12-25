use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
mod process;
mod repair_inspect;
use pivan_domain::task_authority::reconcile_result_identity_is_valid;
use process::{spawn_child_process, stop_child};
use repair_inspect::validate_remote_ci_repair_inspect;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
const OUTPUT_LIMIT: usize = 4 * 1024 * 1024;

pub(crate) enum Operation<'a> {
    Validate,
    VerifyTaskReady(&'a Path),
    InspectIdleTaskReady(&'a Path),
    ProduceTaskReady {
        task: &'a Path,
        channel: &'a Path,
        origin: &'a str,
        event_id: &'a str,
    },
    ReconcilePublication {
        request: &'a Path,
        origin: &'a str,
    },
    CheckAndRepair,
    SaveSessionCopies(&'a str),
    RemoteCiRunFacts(&'a Value),
    DeclineRemoteCiRun(&'a Value),
    ObserveRemoteCi {
        refresh_metadata: bool,
    },
    InspectRemoteCiRepair(&'a Value),
    CreateRemoteCiRepair(&'a Value),
    BeginRemoteCiRepair(&'a Value),
    Regenerate {
        epic: &'a str,
        task: &'a str,
    },
    CleanupSafe,
    RetentionSweep,
    #[cfg(test)]
    RetentionSmoke {
        manifest: &'a str,
        apply: bool,
    },
    InspectSourceWorktree(&'a str),
    InspectDestructiveWorktree(&'a str),
    RemoveDestructiveWorktree {
        checkout: &'a str,
        expected: &'a str,
    },
    RemoveSourceWorktree {
        checkout: &'a str,
        expected: &'a str,
    },
}

impl Operation<'_> {
    fn contract(&self) -> (&'static str, Value, Duration) {
        let (name, payload, seconds) = match self {
            Self::Validate => ("workspace.validate", json!({}), 10),
            Self::VerifyTaskReady(task) => ("task.ready-verify", json!({"taskPath": task}), 10),
            Self::InspectIdleTaskReady(task) => (
                "task.ready-inspect",
                json!({"taskPath": task, "intent": "idle-handoff"}),
                10,
            ),
            Self::ProduceTaskReady {
                task,
                channel,
                origin,
                event_id,
            } => (
                "task.ready-produce",
                json!({"taskPath": task, "channel": channel, "origin": origin, "eventId": event_id}),
                40,
            ),
            Self::ReconcilePublication { request, origin } => (
                "task.publication-reconcile",
                json!({"requestPath": request, "origin": origin}),
                120,
            ),
            Self::CheckAndRepair => ("workspace.check-and-repair", json!({}), 120),
            Self::SaveSessionCopies(batch) => {
                ("task.session-copies-save", json!({"batch": batch}), 120)
            }
            Self::ObserveRemoteCi { refresh_metadata } => (
                "remote-ci.observe",
                if *refresh_metadata {
                    json!({"refreshMetadata": true})
                } else {
                    json!({})
                },
                180,
            ),
            Self::InspectRemoteCiRepair(selection) => {
                ("remote-ci.repair-inspect", (*selection).clone(), 180)
            }
            Self::CreateRemoteCiRepair(selection) => {
                ("remote-ci.repair-create", (*selection).clone(), 180)
            }
            Self::RemoteCiRunFacts(query) => ("remote-ci.run-facts", (*query).clone(), 60),
            Self::DeclineRemoteCiRun(decision) => {
                ("remote-ci.run-decline", (*decision).clone(), 180)
            }
            Self::BeginRemoteCiRepair(binding) => {
                ("remote-ci.repair-start", (*binding).clone(), 180)
            }
            Self::Regenerate { epic, task } => (
                "summaries.regenerate",
                json!({"epic": epic, "task": task}),
                120,
            ),
            Self::CleanupSafe => ("processes.cleanup-safe", json!({}), 120),
            Self::InspectSourceWorktree(checkout) => (
                "source-worktree.inspect",
                json!({"parentPid": std::process::id().to_string(), "checkout": checkout}),
                180,
            ),
            Self::RemoveSourceWorktree { checkout, expected } => (
                "source-worktree.remove",
                json!({"parentPid": std::process::id().to_string(), "checkout": checkout, "expected": expected}),
                300,
            ),
            Self::InspectDestructiveWorktree(checkout) => (
                "source-worktree.inspect-destructive",
                json!({"parentPid": std::process::id().to_string(), "checkout": checkout}),
                180,
            ),
            Self::RemoveDestructiveWorktree { checkout, expected } => (
                "source-worktree.remove-destructive",
                json!({"parentPid": std::process::id().to_string(), "checkout": checkout,
                       "expected": expected, "confirmation": "discard-worktree"}),
                300,
            ),
            Self::RetentionSweep => (
                "retention.sweep",
                json!({"parentPid": std::process::id().to_string()}),
                1800,
            ),
            #[cfg(test)]
            Self::RetentionSmoke { manifest, apply } => {
                if *apply {
                    (
                        "retention.sweep",
                        json!({"parentPid": std::process::id().to_string(), "smokeScope": manifest}),
                        1800,
                    )
                } else {
                    ("retention.inspect", json!({"smokeScope": manifest}), 1800)
                }
            }
        };
        (name, payload, Duration::from_secs(seconds))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Response {
    version: u32,
    id: String,
    operation: String,
    ok: bool,
    result: Value,
    effects: Vec<String>,
    error: Option<OperationError>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OperationError {
    category: String,
    message: String,
    next_action: String,
}

pub(crate) fn executable(workspace: &Path) -> Option<PathBuf> {
    #[cfg(test)]
    {
        let fixture = workspace.join(".test-bin/pivan-harness");
        if fixture.is_file() {
            return Some(fixture);
        }
    }
    #[cfg(not(test))]
    let _ = workspace;
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("PIVAN_APP_OPERATIONS_CLI") {
        let path = PathBuf::from(path);
        if path.is_absolute() && path.is_file() {
            return Some(path);
        }
        return None;
    }
    crate::exec_env::resolved_path("pivan-harness").map(PathBuf::from)
}

fn bounded_read(mut stream: impl Read) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    let mut buffer = [0; 8192];
    let mut exceeded = false;
    loop {
        let count = stream.read(&mut buffer).map_err(|err| err.to_string())?;
        if count == 0 {
            break;
        }
        let room = OUTPUT_LIMIT.saturating_sub(output.len());
        output.extend(buffer.into_iter().take(count.min(room)));
        exceeded |= count > room;
    }
    if exceeded {
        Err("App operation output exceeded 4 MiB; reconcile effects before retry".to_string())
    } else {
        Ok(output)
    }
}

fn decode(raw: &[u8], id: &str, operation: &str) -> Result<Value, String> {
    let response: Response = serde_json::from_slice(raw).map_err(|err| {
        format!("Incompatible app operation response: {err}. Reinstall a compatible Pivan.pkg; no agent CLI fallback")
    })?;
    if response.version != 1 || response.id != id || response.operation != operation {
        return Err(
            "Incompatible or uncorrelated app operation response; reinstall compatible Pivan.pkg"
                .to_string(),
        );
    }
    let expected_effects: &[&str] = match operation {
        "workspace.validate"
        | "task.ready-verify"
        | "task.ready-inspect"
        | "retention.inspect"
        | "remote-ci.repair-inspect"
        | "remote-ci.run-facts"
        | "source-worktree.inspect"
        | "source-worktree.inspect-destructive" => &[],
        "remote-ci.repair-create" | "task.publication-reconcile" => &["exact-task-publication"],
        "remote-ci.repair-start" => &["repair-start-commitment"],
        "remote-ci.run-decline" => &["repair-decision-record"],
        "retention.sweep" => &[
            "task-local-resource-deletion",
            "origin-branch-deletion",
            "system-temp-deletion",
        ],
        "source-worktree.remove" => &["worktree-only-removal"],
        "source-worktree.remove-destructive" => &["destructive-worktree-only-removal"],
        "workspace.check-and-repair" | "summaries.regenerate" => &["generated-summaries"],
        "remote-ci.observe" => &[
            "local-ci-evidence",
            "pr-change-size-record",
            "pr-ci-time-record",
        ],
        "processes.cleanup-safe" => &["safe-stale-process-termination"],
        "task.session-copies-save" => &["task-session-copies"],
        "task.ready-produce" => &["generated-summaries", "guided-ready-request"],
        _ => return Err("Unknown native app operation".to_string()),
    };
    if response.ok && response.effects != expected_effects {
        return Err(
            "Incompatible app operation effects; reinstall a compatible Pivan.pkg".to_string(),
        );
    }
    if !response.ok {
        return Err(match response.error {
            Some(error) => format!(
                "{}: {}\n{}",
                error.category, error.message, error.next_action
            ),
            None => {
                "App operation failed without structured error; reconcile before retry".to_string()
            }
        });
    }
    if response.error.is_some() || !response.result.is_object() {
        return Err("Malformed app operation success result".to_string());
    }
    validate_result(operation, &response.result)?;
    Ok(response.result)
}

fn validate_source_worktree_result(operation: &str, value: &Value) -> bool {
    let state = value.get("state").and_then(Value::as_str);
    matches!(state, Some("eligible" | "refused" | "removed" | "failed"))
        && (!operation.starts_with("source-worktree.inspect") || state != Some("removed"))
        && (!operation.starts_with("source-worktree.remove") || state != Some("eligible"))
        && [
            "workspace",
            "checkout",
            "repository",
            "branch",
            "reason",
            "token",
        ]
        .iter()
        .all(|key| value.get(key).and_then(Value::as_str).is_some())
        && (state != Some("eligible")
            || value
                .get("token")
                .and_then(Value::as_str)
                .is_some_and(|s| s.len() == 64))
}

fn validate_retention_result(operation: &str, value: &Value) -> bool {
    value.get("schemaVersion").and_then(Value::as_u64) == Some(1)
        && value.get("workspace").and_then(Value::as_str).is_some()
        && value.get("applied").and_then(Value::as_bool).is_some()
        && value
            .get("items")
            .and_then(Value::as_array)
            .is_some_and(|items| items.len() <= 200)
        && value.get("counts").is_some_and(|counts| {
            [
                "deleted",
                "skipped",
                "failed",
                "cancelled",
                "eligible",
                "retained",
                "nonterminal",
            ]
            .iter()
            .all(|key| counts.get(key).and_then(Value::as_u64).is_some())
        })
        && value.get("systemTemp").is_none_or(|temp| {
            operation == "retention.sweep"
                && ["removed", "keptYoung", "skipped", "errors"]
                    .iter()
                    .all(|key| temp.get(key).and_then(Value::as_u64).is_some())
                && ["capped", "cancelled"]
                    .iter()
                    .all(|key| temp.get(key).and_then(Value::as_bool).is_some())
                && temp.get("reason").is_some_and(|reason| {
                    reason.is_null() || reason.as_str().is_some_and(|text| text.len() <= 256)
                })
        })
}

fn validate_result(operation: &str, value: &Value) -> Result<(), String> {
    let valid = match operation {
        "source-worktree.inspect"
        | "source-worktree.remove"
        | "source-worktree.inspect-destructive"
        | "source-worktree.remove-destructive" => validate_source_worktree_result(operation, value),
        "task.publication-reconcile" => {
            let text = |pointer| value.pointer(pointer).and_then(Value::as_str);
            reconcile_result_identity_is_valid(
                text("/publication/state"),
                text("/commit"),
                text("/publication/requestId"),
            )
        }
        "remote-ci.repair-inspect" => validate_remote_ci_repair_inspect(value),
        "remote-ci.run-facts" => {
            value.get("epics").is_some_and(Value::is_object)
                && value.get("runs").is_some_and(Value::is_array)
        }
        "remote-ci.run-decline" => value.get("status").and_then(Value::as_str) == Some("declined"),
        "remote-ci.repair-start" => {
            value.get("status").and_then(Value::as_str) == Some("committed")
                && ["taskPath", "rpcSessionId", "sessionPath"]
                    .iter()
                    .all(|key| value.get(*key).and_then(Value::as_str).is_some())
        }
        "remote-ci.repair-create" => {
            value.get("key").and_then(Value::as_str).is_some_and(|key| {
                key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit())
            }) && matches!(
                value.pointer("/publication/state").and_then(Value::as_str),
                Some("published" | "pending" | "uncertain")
            ) && matches!(
                value.pointer("/start/state").and_then(Value::as_str),
                Some("authorized" | "not-requested" | "refused" | "uncertain")
            ) && (value.pointer("/start/state").and_then(Value::as_str) != Some("authorized")
                || (value.pointer("/publication/state").and_then(Value::as_str)
                    == Some("published")
                    && value.get("taskPath").and_then(Value::as_str).is_some()))
                && value.get("nextAction").and_then(Value::as_str).is_some()
        }
        "task.ready-inspect" => match value.get("ready").and_then(Value::as_bool) {
            Some(true) => true,
            Some(false) => value.get("reason").and_then(Value::as_str).is_some(),
            None => false,
        },
        "task.ready-produce" => matches!(
            value.get("status").and_then(Value::as_str),
            Some("retained" | "skipped" | "sync-failed" | "unavailable")
        ),
        "task.ready-verify" => value
            .get("digest")
            .and_then(Value::as_str)
            .is_some_and(|digest| {
                digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit())
            }),
        "workspace.validate" | "workspace.check-and-repair" | "summaries.regenerate" => {
            value.get("exitCode").and_then(Value::as_i64).is_some()
                && value.get("stdout").and_then(Value::as_str).is_some()
                && value.get("stderr").and_then(Value::as_str).is_some()
        }
        "remote-ci.observe" => pivan_domain::remote_ci::valid_branch_health(value),
        "task.session-copies-save" => {
            value.get("written").and_then(Value::as_u64).is_some()
                && value.get("skipped").is_some_and(Value::is_array)
        }
        "retention.inspect" | "retention.sweep" => validate_retention_result(operation, value),
        "processes.cleanup-safe" => {
            value.get("errors").and_then(Value::as_array).is_some()
                && value.get("groups").and_then(Value::as_array).is_some()
                && value.get("apply").is_some_and(|applied| {
                    ["stopped_groups", "skipped_groups", "errors"]
                        .iter()
                        .all(|key| applied.get(key).and_then(Value::as_array).is_some())
                        && applied
                            .get("reclaimed_rss_kb")
                            .and_then(Value::as_u64)
                            .is_some()
                })
        }
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err(format!(
            "Malformed {operation} result; reconcile effects before retry"
        ))
    }
}

pub(crate) fn call(workspace: &Path, operation: Operation<'_>) -> Result<Value, String> {
    call_cancellable(workspace, operation, None)
}

pub(crate) fn call_cancellable(
    workspace: &Path,
    operation: Operation<'_>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, String> {
    call_with_deadline(workspace, operation, cancelled, None).map_err(|error| error.message)
}

#[derive(Debug)]
pub(crate) struct CallError {
    pub(crate) message: String,
    pub(crate) timed_out: bool,
}

impl From<String> for CallError {
    fn from(message: String) -> Self {
        Self {
            message,
            timed_out: false,
        }
    }
}

pub(crate) fn call_retention(workspace: &Path, cancelled: &AtomicBool) -> Result<Value, CallError> {
    call_with_deadline(workspace, Operation::RetentionSweep, Some(cancelled), None)
}

fn call_with_deadline(
    workspace: &Path,
    operation: Operation<'_>,
    cancelled: Option<&AtomicBool>,
    budget: Option<Duration>,
) -> Result<Value, CallError> {
    let id = format!(
        "app-{}-{}",
        std::process::id(),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    );
    let retention = operation.contract().0 == "retention.sweep";
    let started_at = chrono::Utc::now().to_rfc3339();
    let started = Instant::now();
    let result = call_process(workspace, operation, cancelled, budget, &id);
    let not_admitted = result.as_ref().is_ok_and(|report| {
        (report.get("deferred").and_then(Value::as_bool) == Some(true)
            && report.pointer("/counts/failed").and_then(Value::as_i64) == Some(0)
            && report.pointer("/counts/deleted").and_then(Value::as_i64) == Some(0))
            || report
                .get("items")
                .and_then(Value::as_array)
                .is_some_and(|items| {
                    items.iter().any(|item| {
                        item.get("reason")
                            .and_then(Value::as_str)
                            .is_some_and(|reason| reason.contains("sweep already active"))
                    })
                })
    });
    if retention && !not_admitted {
        let outcome = if result.as_ref().is_err_and(|error| error.timed_out) {
            "timeout"
        } else if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
            "cancelled"
        } else if result.as_ref().map_or(true, |report| {
            report
                .pointer("/counts/failed")
                .and_then(Value::as_u64)
                .unwrap_or(0)
                > 0
        }) {
            "failed"
        } else {
            "returned"
        };
        let observation = json!({"schemaVersion": 1, "runId": id, "nativePid": std::process::id(),
            "startedAt": started_at, "finishedAt": chrono::Utc::now().to_rfc3339(),
            "elapsedSeconds": started.elapsed().as_secs_f64(), "outcome": outcome,
            "error": result.as_ref().err().map(|error| error.message.chars().take(1000).collect::<String>()),
            "counts": result.as_ref().ok().and_then(|report| report.get("counts")),
            "effects": "Consult same-run helper checkpoint and resource journals; interruption does not imply rollback"});
        let saved = crate::task_resource_fence::admit(workspace)
            .and_then(|lease| lease.record_retention_transport(&observation));
        if let Err(error) = saved {
            return match result {
                Ok(_) => Err(format!("Retention returned but native diagnostic persistence failed: {error}; reconcile persisted effects").into()),
                Err(mut original) => {
                    original.message.push_str(&format!("; native diagnostic persistence failed: {error}"));
                    Err(original)
                }
            };
        }
    }
    result
}

#[allow(
    clippy::too_many_arguments,
    reason = "process output finalization needs all context"
)]
fn collect_and_finalize_output<F: Fn() -> bool>(
    output_rx: std::sync::mpsc::Receiver<(u8, Result<Vec<u8>, String>)>,
    mut interrupted: Option<bool>,
    deadline_reached: F,
    cancelled: Option<&std::sync::atomic::AtomicBool>,
    graceful_cancellation: bool,
    child: &mut std::process::Child,
    id: &str,
    name: &str,
    status: std::io::Result<std::process::ExitStatus>,
) -> Result<Value, CallError> {
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut received = 0;
    let mut output_error = None;
    while received < 3 && interrupted.is_none() {
        if deadline_reached()
            || (!graceful_cancellation
                && cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)))
        {
            interrupted = Some(deadline_reached());
            break;
        }
        match output_rx.recv_timeout(Duration::from_millis(20)) {
            Ok((stream, bytes)) => {
                match bytes {
                    Ok(bytes) => match stream {
                        1 => stdout = bytes,
                        2 => stderr = bytes,
                        _ => {}
                    },
                    Err(error) => {
                        output_error.get_or_insert(error);
                    }
                }
                received += 1;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(_) => return Err("App output readers disconnected".to_string().into()),
        }
    }
    if interrupted.is_some() {
        #[cfg(unix)]
        if let Ok(group) = i32::try_from(child.id()) {
            unsafe { libc::kill(-group, libc::SIGKILL) };
        }
    }
    if let Some(timed_out) = interrupted {
        let reason = if timed_out { "timed out" } else { "cancelled" };
        return Err(CallError {
            message: format!("App operation {name} {reason}; effects may be unknown. Reconcile persisted/remote state before retry"),
            timed_out,
        });
    }
    if let Some(error) = output_error {
        return Err(error.into());
    }
    let result = decode(&stdout, id, name)?;
    let status = status.map_err(|err| err.to_string())?;
    if !status.success() {
        return Err(format!(
            "App operation process failed ({status}, pid {}): {}",
            child.id(),
            String::from_utf8_lossy(&stderr)
                .chars()
                .take(4000)
                .collect::<String>()
        )
        .into());
    }
    Ok(result)
}

fn call_process(
    workspace: &Path,
    operation: Operation<'_>,
    cancelled: Option<&AtomicBool>,
    budget: Option<Duration>,
    id: &str,
) -> Result<Value, CallError> {
    let path = executable(workspace).ok_or_else(|| {
        "Required installed command is missing: pivan-harness; reinstall compatible Pivan.pkg"
            .to_string()
    })?;
    let (name, payload, timeout) = operation.contract();
    let timeout = budget.unwrap_or(timeout);
    let graceful_cancellation = name == "retention.sweep" || name.starts_with("source-worktree.");
    let request = json!({"version": 1, "id": id, "operation": name,
        "workspace": workspace, "payload": payload});
    if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
        return Err("App operation cancelled before execution"
            .to_string()
            .into());
    }
    let mut input = serde_json::to_vec(&request).map_err(|err| err.to_string())?;
    if graceful_cancellation {
        input.push(b'\n');
    }
    let input_budget = if name == "task.session-copies-save" {
        512 * 1024
    } else {
        8192
    };
    if input.len() > input_budget {
        return Err("App request exceeds native identity budget"
            .to_string()
            .into());
    }
    let (mut child, mut stdin, stdout, stderr) =
        spawn_child_process(workspace, path, name, id, graceful_cancellation)?;
    let (output_tx, output_rx) = std::sync::mpsc::channel();
    let error_tx = output_tx.clone();
    let input_tx = output_tx.clone();
    let (parent_tx, parent_rx) = std::sync::mpsc::channel();
    let mut parent_stream = Some(parent_rx);
    thread::spawn(move || {
        let written = stdin
            .write_all(&input)
            .map(|()| Vec::new())
            .map_err(|err| format!("App input write failed: {err}"));
        if graceful_cancellation {
            drop(parent_tx.send(stdin));
        } else {
            drop(stdin);
        }
        drop(input_tx.send((0, written)));
    });
    thread::spawn(move || drop(output_tx.send((1, bounded_read(stdout)))));
    thread::spawn(move || drop(error_tx.send((2, bounded_read(stderr)))));
    let started = Instant::now();
    #[cfg(test)]
    let checkpoint = (name == "retention.sweep").then(|| tests::timeout_marker(workspace));
    let deadline_reached = || {
        #[cfg(test)]
        if checkpoint.as_ref().is_some_and(|path| path.is_file()) {
            return true;
        }
        started.elapsed() >= timeout
    };
    let mut interrupted = None;
    let mut cancellation_sent = false;
    let status = loop {
        let cancel_requested = cancelled.is_some_and(|flag| flag.load(Ordering::Acquire));
        if graceful_cancellation && cancel_requested && !cancellation_sent {
            parent_stream.take();
            cancellation_sent = true;
        }
        if deadline_reached() || (cancel_requested && !graceful_cancellation) {
            interrupted = Some(deadline_reached());
            #[cfg(unix)]
            if let Ok(group) = i32::try_from(child.id()) {
                unsafe { libc::kill(-group, libc::SIGKILL) };
            }
            stop_child(&mut child);
            break child.wait();
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(err) => {
                stop_child(&mut child);
                break Err(err);
            }
        }
    };
    collect_and_finalize_output(
        output_rx,
        interrupted,
        deadline_reached,
        cancelled,
        graceful_cancellation,
        &mut child,
        id,
        name,
        status,
    )
}

pub(crate) fn require_validation_success(result: &Value) -> Result<(), String> {
    pivan_domain::readiness::validation::ValidationEvaluation {
        exit_code: result.get("exitCode").and_then(Value::as_i64),
        stdout: result.get("stdout").and_then(Value::as_str).unwrap_or(""),
        stderr: result.get("stderr").and_then(Value::as_str).unwrap_or(""),
    }
    .require_success()
}

#[cfg(test)]
mod tests;
