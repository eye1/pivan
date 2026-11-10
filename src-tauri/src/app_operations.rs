//! Typed native adapter for the independent, versioned app operational contract.
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
const OUTPUT_LIMIT: usize = 4 * 1024 * 1024;

pub(crate) enum Operation<'a> {
    Validate,
    // Legacy read-only wire operation remains covered, but storage display no
    // longer uses deletion permission as physical membership.
    #[cfg(test)]
    StorageDisposableInventory,
    VerifyTaskReady(&'a Path),
    ReconcilePublication {
        request: &'a Path,
        origin: &'a str,
    },
    CheckAndRepair,
    ObserveRemoteCi {
        refresh_metadata: bool,
    },
    InspectRemoteCiRepair(&'a Value),
    CreateRemoteCiRepair(&'a Value),
    BeginRemoteCiRepair(&'a Value),
    MergeControl(&'a Value),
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
            #[cfg(test)]
            Self::StorageDisposableInventory => ("storage.disposable-inventory", json!({}), 10),
            Self::VerifyTaskReady(task) => ("task.ready-verify", json!({"taskPath": task}), 10),
            Self::ReconcilePublication { request, origin } => (
                "task.publication-reconcile",
                json!({"requestPath": request, "origin": origin}),
                120,
            ),
            Self::CheckAndRepair => ("workspace.check-and-repair", json!({}), 120),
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
            Self::BeginRemoteCiRepair(binding) => {
                ("remote-ci.repair-start", (*binding).clone(), 180)
            }
            Self::MergeControl(control) => ("remote-ci.merge-control", (*control).clone(), 60),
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
        let remaining = OUTPUT_LIMIT.saturating_sub(output.len());
        output.extend_from_slice(&buffer[..count.min(remaining)]);
        exceeded |= count > remaining;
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
        "storage.disposable-inventory"
        | "workspace.validate"
        | "task.ready-verify"
        | "task.ready-inspect"
        | "retention.inspect"
        | "remote-ci.repair-inspect" => &[],
        "remote-ci.repair-create" => &["exact-task-publication"],
        "remote-ci.repair-start" => &["repair-start-commitment"],
        "retention.sweep" => &["task-local-resource-deletion", "origin-branch-deletion"],
        "source-worktree.inspect" | "source-worktree.inspect-destructive" => &[],
        "source-worktree.remove" => &["worktree-only-removal"],
        "source-worktree.remove-destructive" => &["destructive-worktree-only-removal"],
        "workspace.check-and-repair" | "summaries.regenerate" => &["generated-summaries"],
        "remote-ci.observe" => &["local-ci-evidence"],
        "remote-ci.merge-control" => &["merge-delegation-control"],
        "processes.cleanup-safe" => &["safe-stale-process-termination"],
        "task.publication-reconcile" => &["exact-task-publication"],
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

fn validate_result(operation: &str, value: &Value) -> Result<(), String> {
    let valid = match operation {
        "storage.disposable-inventory" => {
            value.get("complete").and_then(Value::as_bool).is_some()
                && value
                    .get("targets")
                    .and_then(Value::as_array)
                    .is_some_and(|targets| {
                        targets.len() <= 16384
                            && targets.iter().all(|target| {
                                target
                                    .get("path")
                                    .and_then(Value::as_str)
                                    .is_some_and(|path| path.len() <= 4096)
                                    && target.get("device").and_then(Value::as_u64).is_some()
                                    && target.get("inode").and_then(Value::as_u64).is_some()
                            })
                    })
        }
        "source-worktree.inspect"
        | "source-worktree.remove"
        | "source-worktree.inspect-destructive"
        | "source-worktree.remove-destructive" => {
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
                    || value["token"].as_str().is_some_and(|s| s.len() == 64))
        }
        "task.publication-reconcile" => {
            value.get("commit").and_then(Value::as_str).is_some()
                && matches!(
                    value["publication"]["state"].as_str(),
                    Some("published" | "pending" | "uncertain")
                )
                && value["publication"]["requestId"] == value["commit"]
        }
        "remote-ci.repair-inspect" => {
            value["runId"].as_u64().is_some_and(|id| id > 0)
                && value["attempt"].as_u64().is_some_and(|attempt| attempt > 0)
                && value["headSha"].as_str().is_some_and(|sha| sha.len() == 40)
                && value["scope"] == "protected-run-v2"
                && ["epics", "availableEpics"].iter().all(|key| {
                    value[key].as_array().is_some_and(|items| {
                        items.len() <= 100
                            && items
                                .iter()
                                .map(|item| item["path"].as_str())
                                .collect::<std::collections::HashSet<_>>()
                                .len()
                                == items.len()
                            && items.iter().all(|item| {
                                item["path"].as_str().is_some_and(|path| !path.is_empty())
                                    && item["label"]
                                        .as_str()
                                        .is_some_and(|label| !label.is_empty())
                            })
                    })
                })
                && value["epics"] == value["availableEpics"]
                && value["destinationDiagnostics"]
                    .as_array()
                    .is_some_and(|items| {
                        items.len() <= 100
                            && items.iter().all(|item| {
                                item.as_object().is_some_and(|fields| fields.len() == 4)
                                    && ["epicPath", "label", "message"].iter().all(|key| {
                                        item[key].as_str().is_some_and(|text| {
                                            !text.is_empty() && text.chars().count() <= 512
                                        })
                                    })
                                    && matches!(
                                        item["kind"].as_str(),
                                        Some("setup-required" | "unavailable")
                                    )
                                    && !value["epics"].as_array().is_some_and(|epics| {
                                        epics.iter().any(|epic| epic["path"] == item["epicPath"])
                                    })
                            })
                    })
                && value["selection"].as_str().is_some_and(|snapshot| {
                    !snapshot.is_empty() && snapshot.chars().count() <= 16000
                })
                && value["failures"].as_array().is_some_and(|items| {
                    if items.is_empty() {
                        let failure = &value["runFailure"];
                        failure.as_object().is_some_and(|fields| fields.len() == 5)
                            && failure["kind"] == "no-jobs"
                            && failure["status"] == "completed"
                            && matches!(
                                failure["conclusion"].as_str(),
                                Some("failure" | "timed_out" | "action_required")
                            )
                            && failure.get("cause") == Some(&Value::Null)
                            && value["selection"]
                                .as_str()
                                .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                                .is_some_and(|selection| {
                                    selection["runFailure"] == *failure
                                        && selection["failures"] == value["failures"]
                                        && ["scope", "runId", "attempt", "headSha"]
                                            .iter()
                                            .all(|key| selection[key] == value[key])
                                        && selection["repository"].as_str().is_some_and(|repo| {
                                            failure["runUrl"]
                                                == format!(
                                                    "https://github.com/{repo}/actions/runs/{}",
                                                    value["runId"]
                                                )
                                        })
                                })
                    } else {
                        value.get("runFailure").is_none()
                            && items.len() <= 64
                            && items.iter().all(|item| {
                                item["jobId"].as_u64().is_some_and(|id| id > 0)
                                    && item["name"]
                                        .as_str()
                                        .is_some_and(|name| !name.is_empty() && name.len() <= 2048)
                                    && item["jobUrl"].as_str().is_some_and(|url| !url.is_empty())
                                    && matches!(
                                        item["conclusion"].as_str(),
                                        Some("failure" | "timed_out" | "action_required")
                                    )
                            })
                    }
                })
        }
        "remote-ci.repair-start" => {
            value["status"] == "committed"
                && ["taskPath", "rpcSessionId", "sessionPath"]
                    .iter()
                    .all(|key| value[key].as_str().is_some())
        }
        "remote-ci.repair-create" => {
            value["key"].as_str().is_some_and(|key| {
                key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit())
            }) && matches!(
                value["publication"]["state"].as_str(),
                Some("published" | "pending" | "uncertain")
            ) && matches!(
                value["start"]["state"].as_str(),
                Some("authorized" | "not-requested" | "refused" | "uncertain")
            ) && (value["start"]["state"] != "authorized"
                || (value["publication"]["state"] == "published"
                    && value["taskPath"].as_str().is_some()))
                && value["nextAction"].as_str().is_some()
        }
        "task.ready-inspect" => match value.get("ready").and_then(Value::as_bool) {
            Some(true) => true,
            Some(false) => value.get("reason").and_then(Value::as_str).is_some(),
            None => false,
        },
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
        "remote-ci.merge-control" => {
            ["taskPath", "requestId", "headSha", "state", "message"]
                .iter()
                .all(|key| value.get(key).and_then(Value::as_str).is_some())
                && value.get("generation").and_then(Value::as_u64).is_some()
                && value.get("inFlight").and_then(Value::as_bool).is_some()
        }
        "retention.inspect" | "retention.sweep" => {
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
        }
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
    call_with_deadline(workspace, operation, cancelled, None)
}

fn call_with_deadline(
    workspace: &Path,
    operation: Operation<'_>,
    cancelled: Option<&AtomicBool>,
    budget: Option<Duration>,
) -> Result<Value, String> {
    let id = format!(
        "app-{}-{}",
        std::process::id(),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    );
    let retention = operation.contract().0 == "retention.sweep";
    let started_at = chrono::Utc::now().to_rfc3339();
    let started = Instant::now();
    let result = call_process(workspace, operation, cancelled, budget, &id);
    // Non-admitted attempts must not replace the actual sweep's observations.
    let not_admitted = result.as_ref().is_ok_and(|report| {
        (report["deferred"] == true
            && report["counts"]["failed"] == 0
            && report["counts"]["deleted"] == 0)
            || report["items"].as_array().is_some_and(|items| {
                items.iter().any(|item| {
                    item["reason"]
                        .as_str()
                        .is_some_and(|reason| reason.contains("sweep already active"))
                })
            })
    });
    if retention && !not_admitted {
        let outcome = if result
            .as_ref()
            .err()
            .is_some_and(|error| error.starts_with("App operation retention.sweep timed out"))
        {
            "timeout"
        } else if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
            "cancelled"
        } else if result.as_ref().map_or(true, |report| {
            report["counts"]["failed"].as_u64().unwrap_or(0) > 0
        }) {
            "failed"
        } else {
            "returned"
        };
        let observation = json!({"schemaVersion": 1, "runId": id, "nativePid": std::process::id(),
            "startedAt": started_at, "finishedAt": chrono::Utc::now().to_rfc3339(),
            "elapsedSeconds": started.elapsed().as_secs_f64(), "outcome": outcome,
            "error": result.as_ref().err().map(|error| error.chars().take(1000).collect::<String>()),
            "counts": result.as_ref().ok().map(|report| &report["counts"]),
            "effects": "Consult same-run helper checkpoint and resource journals; interruption does not imply rollback"});
        let saved = crate::task_resource_fence::admit(workspace)
            .and_then(|lease| lease.record_retention_transport(&observation));
        if let Err(error) = saved {
            return match result {
                Ok(_) => Err(format!("Retention returned but native diagnostic persistence failed: {error}; reconcile persisted effects")),
                Err(original) => Err(format!("{original}; native diagnostic persistence failed: {error}")),
            };
        }
    }
    result
}

fn call_process(
    workspace: &Path,
    operation: Operation<'_>,
    cancelled: Option<&AtomicBool>,
    budget: Option<Duration>,
    id: &str,
) -> Result<Value, String> {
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
        return Err("App operation cancelled before execution".to_string());
    }
    let mut input = serde_json::to_vec(&request).map_err(|err| err.to_string())?;
    if graceful_cancellation {
        input.push(b'\n');
    }
    if input.len() > 8192 {
        return Err("App request exceeds native identity budget".to_string());
    }
    let mut command = Command::new(path);
    command.arg("app");
    if graceful_cancellation {
        command.arg("--parent-stream");
    }
    command
        .current_dir(workspace)
        .env("PATH", crate::exec_env::startup_safe_augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("PIVAN_RETENTION_RUN_ID", id)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|err| format!("Failed to start app operation {name}: {err}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or("App operation stdin unavailable")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("App operation stdout unavailable")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("App operation stderr unavailable")?;
    let (output_tx, output_rx) = std::sync::mpsc::channel();
    let error_tx = output_tx.clone();
    let input_tx = output_tx.clone();
    // The writer endpoint is the parent's lifetime capability. Closing it
    // requests cancellation through EOF, even with intervening launchers.
    let (parent_tx, parent_rx) = std::sync::mpsc::channel();
    let mut parent_stream = Some(parent_rx);
    thread::spawn(move || {
        let written = stdin
            .write_all(&input)
            .map(|()| Vec::new())
            .map_err(|err| format!("App input write failed: {err}"));
        if graceful_cancellation {
            let _ = parent_tx.send(stdin);
        } else {
            drop(stdin);
        }
        let _ = input_tx.send((0, written));
    });
    thread::spawn(move || {
        let _ = output_tx.send((1, bounded_read(stdout)));
    });
    thread::spawn(move || {
        let _ = error_tx.send((2, bounded_read(stderr)));
    });
    let started = Instant::now();
    let mut interrupted = None;
    let mut cancellation_sent = false;
    let status = loop {
        let cancel_requested = cancelled.is_some_and(|flag| flag.load(Ordering::Acquire));
        if graceful_cancellation && cancel_requested && !cancellation_sent {
            // Never signal a guessed Python PID: launchers may remain its parent.
            // EOF lets an in-flight operation finish, then refuses new mutations.
            parent_stream.take();
            cancellation_sent = true;
        }
        if started.elapsed() >= timeout || (cancel_requested && !graceful_cancellation) {
            interrupted = Some(if started.elapsed() >= timeout {
                "timed out"
            } else {
                "cancelled"
            });
            #[cfg(unix)]
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.kill();
            break child.wait();
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(err) => {
                let _ = child.kill();
                break Err(err);
            }
        }
    };
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut received = 0;
    let mut output_error = None;
    while received < 3 && interrupted.is_none() {
        if started.elapsed() >= timeout
            || (!graceful_cancellation
                && cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)))
        {
            interrupted = Some(if started.elapsed() >= timeout {
                "timed out"
            } else {
                "cancelled"
            });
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
            Err(_) => return Err("App output readers disconnected".to_string()),
        }
    }
    if interrupted.is_some() {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
    }
    if let Some(reason) = interrupted {
        return Err(format!("App operation {name} {reason}; effects may be unknown. Reconcile persisted/remote state before retry"));
    }
    if let Some(error) = output_error {
        return Err(error);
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
        ));
    }
    Ok(result)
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
mod tests {
    use super::*;
    #[test]
    fn retention_smoke_contract_is_narrow_and_portable() {
        // Keep this wire contract exercised on Linux too: destructive connected
        // fixtures are macOS-only, but all-target guardrails compile test DTOs.
        let manifest = "/ws/tmp/E0005/T0001/retention-smoke/allowlist.json";
        for apply in [false, true] {
            let (name, payload, deadline) =
                Operation::RetentionSmoke { manifest, apply }.contract();
            assert_eq!(
                name,
                if apply {
                    "retention.sweep"
                } else {
                    "retention.inspect"
                }
            );
            assert_eq!(deadline, Duration::from_secs(1800));
            let expected = if apply {
                json!({"parentPid": std::process::id().to_string(), "smokeScope": manifest})
            } else {
                json!({"smokeScope": manifest})
            };
            assert_eq!(payload, expected);
        }
    }

    #[test]
    fn storage_inventory_has_no_input_paths_or_mutation_effects() {
        let (name, payload, deadline) = Operation::StorageDisposableInventory.contract();
        assert_eq!(name, "storage.disposable-inventory");
        assert_eq!(payload, json!({}));
        assert_eq!(deadline, Duration::from_secs(10));
        let mut envelope = json!({"version": 1, "id": "storage", "operation": name, "ok": true,
            "result": {"targets": [{"path": "/fixture/tmp/E0005/T0001/disposable", "device": 1, "inode": 2}], "complete": true}, "effects": [], "error": null});
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "storage", name).is_ok());
        envelope["effects"] = json!(["generated-summaries"]);
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "storage", name).is_err());
        envelope["effects"] = json!([]);
        envelope["result"]["targets"][0]["inode"] = json!("unknown");
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "storage", name).is_err());
    }

    #[test]
    fn worktree_contract_never_confuses_inspection_removal_or_effects() {
        let (name, payload, _) = Operation::RemoveSourceWorktree {
            checkout: "/trees/repo/task",
            expected: "a",
        }
        .contract();
        assert_eq!(name, "source-worktree.remove");
        assert_eq!(payload["parentPid"], std::process::id().to_string());
        assert_eq!(payload["expected"], "a");
        let mut result = json!({"state": "eligible", "workspace": "/ws", "checkout": "/trees/repo/task", "repository": "repo", "branch": "task", "reason": "ok", "token": "a".repeat(64)});
        assert!(validate_result("source-worktree.inspect", &result).is_ok());
        assert!(validate_result("source-worktree.remove", &result).is_err());
        result["state"] = json!("removed");
        assert!(validate_result("source-worktree.inspect", &result).is_err());
        assert!(validate_result("source-worktree.remove", &result).is_ok());
        let mut envelope = json!({"version": 1, "id": "x", "operation": name, "ok": true,
            "result": result, "effects": [], "error": null});
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", name).is_err());
        envelope["effects"] = json!(["worktree-only-removal"]);
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", name).is_ok());
        let (destructive, payload, _) = Operation::RemoveDestructiveWorktree {
            checkout: "/trees/repo/task",
            expected: "a",
        }
        .contract();
        assert_eq!(payload["confirmation"], "discard-worktree");
        envelope["operation"] = json!(destructive);
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", destructive).is_err());
        envelope["effects"] = json!(["destructive-worktree-only-removal"]);
        assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", destructive).is_ok());
        assert!(
            validate_result("source-worktree.inspect-destructive", &envelope["result"]).is_err()
        );
    }

    #[test]
    fn retention_requires_explicit_matching_local_and_origin_effect_inventory() {
        let result = json!({"schemaVersion": 1, "workspace": "/fixture", "applied": true,
            "items": [], "counts": {"deleted": 0, "skipped": 0, "failed": 0, "cancelled": 0,
            "eligible": 0, "retained": 0, "nonterminal": 0}, "nextSweepSeconds": 3600});
        let mut envelope = json!({"version": 1, "id": "x", "operation": "retention.sweep",
            "ok": true, "result": result, "effects": ["task-local-resource-deletion"], "error": null});
        assert!(decode(
            &serde_json::to_vec(&envelope).unwrap(),
            "x",
            "retention.sweep"
        )
        .is_err());
        envelope["effects"] = json!(["task-local-resource-deletion", "origin-branch-deletion"]);
        assert!(decode(
            &serde_json::to_vec(&envelope).unwrap(),
            "x",
            "retention.sweep"
        )
        .is_ok());
        envelope["effects"] = json!(["origin-branch-deletion"]);
        assert!(decode(
            &serde_json::to_vec(&envelope).unwrap(),
            "x",
            "retention.sweep"
        )
        .is_err());
        envelope["operation"] = json!("retention.inspect");
        assert!(decode(
            &serde_json::to_vec(&envelope).unwrap(),
            "x",
            "retention.inspect"
        )
        .is_err());
        envelope["effects"] = json!([]);
        assert!(decode(
            &serde_json::to_vec(&envelope).unwrap(),
            "x",
            "retention.inspect"
        )
        .is_ok());
    }

    #[test]
    fn protected_no_jobs_requires_explicit_matching_run_failure() {
        let run_failure = json!({"kind":"no-jobs", "status":"completed", "conclusion":"failure",
            "runUrl":"https://github.com/example/source/actions/runs/42", "cause":null});
        let mut value = json!({"runId":42,"attempt":2,"headSha":"a".repeat(40),"scope":"protected-run-v2",
            "epics":[],"availableEpics":[],"destinationDiagnostics":[],"failures":[],"runFailure":run_failure});
        let mut selection = value.clone();
        selection["repository"] = json!("example/source");
        value["selection"] = json!(selection.to_string());
        assert!(validate_result("remote-ci.repair-inspect", &value).is_ok());
        for (key, replacement) in [
            ("kind", json!("jobs")),
            ("status", json!("in_progress")),
            ("conclusion", json!("success")),
            ("runUrl", json!("https://example.invalid")),
            ("cause", json!("guessed workflow defect")),
            ("extra", json!(true)),
        ] {
            let mut damaged = value.clone();
            damaged["runFailure"][key] = replacement;
            assert!(
                validate_result("remote-ci.repair-inspect", &damaged).is_err(),
                "{key}"
            );
        }
        let mut damaged = value.clone();
        damaged.as_object_mut().unwrap().remove("runFailure");
        assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
        damaged = value.clone();
        damaged["runFailure"]
            .as_object_mut()
            .unwrap()
            .remove("cause");
        assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
        damaged = value.clone();
        damaged["attempt"] = json!(3);
        assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
        damaged = value.clone();
        damaged["failures"] =
            json!([{"jobId":1,"name":"fake","jobUrl":"invented","conclusion":"failure"}]);
        assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
        // Ordinary job evidence remains compatible, with no no-job discriminator.
        damaged.as_object_mut().unwrap().remove("runFailure");
        assert!(validate_result("remote-ci.repair-inspect", &damaged).is_ok());
    }

    #[test]
    fn repair_destinations_require_verified_agreement_and_separate_bounded_diagnostics() {
        let epic = json!({"path":"/ws/epics/E0007-done", "label":"E0007-done"});
        let diagnostic = json!({"epicPath":"/ws/epics/E0008-setup", "label":"E0008-setup",
            "kind":"setup-required", "message":"Configure exact repository/base CI and source clone setup."});
        let value = json!({"runId":42,"attempt":2,"headSha":"a".repeat(40),"scope":"protected-run-v2",
            "selection":"bounded-snapshot", "epics":[epic], "availableEpics":[epic],
            "destinationDiagnostics":[diagnostic],
            "failures":[{"jobId":1,"name":"tests","jobUrl":"canonical","conclusion":"failure"}]});
        assert!(validate_result("remote-ci.repair-inspect", &value).is_ok());
        for (key, replacement) in [
            ("destinationDiagnostics", Value::Null),
            (
                "destinationDiagnostics",
                json!([{ "epicPath":"/setup", "label":"Setup", "kind":"ready", "message":"unsafe" }]),
            ),
            (
                "destinationDiagnostics",
                json!([{ "epicPath":epic["path"], "label":"Same", "kind":"unavailable", "message":"not selectable" }]),
            ),
            (
                "destinationDiagnostics",
                json!([{ "epicPath":"/setup", "label":"Setup", "kind":"unavailable", "message":"x".repeat(513) }]),
            ),
            ("availableEpics", json!([])),
            ("epics", json!([epic, epic])),
        ] {
            let mut damaged = value.clone();
            damaged[key] = replacement;
            assert!(
                validate_result("remote-ci.repair-inspect", &damaged).is_err(),
                "{key}"
            );
        }
    }

    #[test]
    fn rejects_skew_malformed_and_uncorrelated_responses() {
        assert!(validate_result("task.ready-inspect", &json!({"ready": true})).is_ok());
        assert!(validate_result(
            "task.ready-inspect",
            &json!({"ready": false, "reason": "blocked"})
        )
        .is_ok());
        assert!(validate_result("task.ready-inspect", &json!({"ready": false})).is_err());
        assert!(validate_result("task.ready-inspect", &json!({"ready": "yes"})).is_err());
        assert!(validate_result("task.ready-verify", &json!({"digest": "invalid"})).is_err());
        assert!(validate_result("task.ready-verify", &json!({"digest": "a".repeat(64)})).is_ok());
        assert!(decode(b"legacy CLI output", "x", "workspace.validate").is_err());
        let mut value = json!({"version": 1, "id": "x", "operation": "workspace.validate", "ok": true,
            "result": {"exitCode": 0, "stdout": "", "stderr": ""}, "effects": [], "error": null});
        assert!(decode(
            &serde_json::to_vec(&value).unwrap(),
            "x",
            "workspace.validate"
        )
        .is_ok());
        value["version"] = json!(2);
        assert!(decode(
            &serde_json::to_vec(&value).unwrap(),
            "x",
            "workspace.validate"
        )
        .is_err());
        value["version"] = json!(1);
        assert!(decode(
            &serde_json::to_vec(&value).unwrap(),
            "y",
            "workspace.validate"
        )
        .is_err());
        assert!(decode(
            &serde_json::to_vec(&value).unwrap(),
            "x",
            "summaries.regenerate"
        )
        .is_err());
        value["result"]["exitCode"] = json!(7);
        let completed = decode(
            &serde_json::to_vec(&value).unwrap(),
            "x",
            "workspace.validate",
        )
        .unwrap();
        assert_eq!(
            require_validation_success(&completed).unwrap_err(),
            "Harness validation exited with 7: "
        );
        assert!(require_validation_success(&json!({})).is_err());
        for operation in [
            "workspace.validate",
            "workspace.check-and-repair",
            "summaries.regenerate",
            "remote-ci.observe",
            "remote-ci.execute-delegation",
            "processes.cleanup-safe",
        ] {
            assert!(validate_result(operation, &json!({})).is_err());
        }
        value["effects"] = json!(["checked-pr-merge"]);
        assert!(decode(
            &serde_json::to_vec(&value).unwrap(),
            "x",
            "workspace.validate"
        )
        .is_err());
    }
    #[test]
    fn process_timeout_cancellation_and_inherited_pipe_are_bounded() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(".test-bin")).unwrap();
        let fixture = root.path().join(".test-bin/pivan-harness");
        std::fs::write(&fixture, "#!/bin/sh\n/bin/sleep 10 &\nexit 0\n").unwrap();
        std::fs::set_permissions(&fixture, std::fs::Permissions::from_mode(0o755)).unwrap();
        let started = Instant::now();
        let result = call_with_deadline(
            root.path(),
            Operation::CleanupSafe,
            None,
            Some(Duration::from_millis(100)),
        );
        let error = result.unwrap_err();
        assert!(error.contains("timed out"));
        assert!(error.contains("effects may be unknown"));
        assert!(started.elapsed() < Duration::from_secs(2));
        let cancelled = AtomicBool::new(true);
        assert!(
            call_cancellable(root.path(), Operation::CleanupSafe, Some(&cancelled))
                .unwrap_err()
                .contains("before execution")
        );
        std::fs::write(&fixture, "#!/bin/sh\n/bin/sleep 10\n").unwrap();
        let cancelled = std::sync::Arc::new(AtomicBool::new(false));
        let signal = cancelled.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(100));
            signal.store(true, Ordering::Release);
        });
        assert!(
            call_cancellable(root.path(), Operation::CleanupSafe, Some(&cancelled))
                .unwrap_err()
                .contains("cancelled")
        );
    }

    #[test]
    fn retention_timeout_preserves_real_checkpoint_and_partial_effects() {
        use crate::test_support::env_guard;
        let _guard = env_guard();
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        for completed in [0, 1, 2] {
            let root = tempfile::tempdir().unwrap();
            let prepared = Command::new("python3")
                .arg(source.join("tools/pivan-harness/tests/fixtures/retention_termination.py"))
                .arg("--prepare")
                .arg(root.path())
                .arg(completed.to_string())
                .output()
                .unwrap();
            assert!(
                prepared.status.success(),
                "{}",
                String::from_utf8_lossy(&prepared.stderr)
            );
            let task = root
                .path()
                .join("epics/E0005-fixture/T0001-example/kanban.json");
            let before = std::fs::read(&task).unwrap();
            let error = call_with_deadline(
                root.path(),
                Operation::RetentionSweep,
                None,
                Some(Duration::from_secs(3)),
            )
            .unwrap_err();
            assert!(error.contains("timed out"), "{error}");
            let state = root.path().join("tmp/.pivan-maintenance");
            let ledger: Value =
                serde_json::from_slice(&std::fs::read(state.join("retention-v1.json")).unwrap())
                    .unwrap();
            let native: Value = serde_json::from_slice(
                &std::fs::read(state.join("retention-native-v1.json")).unwrap(),
            )
            .unwrap();
            let checkpoint = &ledger["sweepProgress"];
            assert_eq!(native["outcome"], "timeout");
            assert_eq!(native["runId"], checkpoint["runId"]);
            assert_eq!(
                checkpoint["stage"],
                if completed == 2 {
                    "scratch-effect"
                } else {
                    "scratch-planning"
                }
            );
            assert_eq!(checkpoint["state"], "incomplete");
            assert_eq!(
                checkpoint["counts"]["scratch"]["completed"]
                    .as_u64()
                    .unwrap_or(0),
                u64::from(completed == 1)
            );
            if completed == 2 {
                assert_eq!(checkpoint["effects"][0]["state"], "uncertain");
                assert_eq!(
                    ledger["reports"].as_array().unwrap().last().unwrap()["state"],
                    "started"
                );
            }
            assert_eq!(root.path().join("tmp/E0005/T0001").exists(), completed == 0);
            assert!(root.path().join("tmp/E0005/T0002/sentinel").exists());
            assert_eq!(std::fs::read(&task).unwrap(), before);
            println!(
                "Native timeout smoke: {}",
                json!({"scenario": completed, "confirmedCompleted": u64::from(completed == 1), "checkpoint": checkpoint, "native": native,
                "preserved": ["unattempted sibling scratch", "task bytes", "refs and primary"]})
            );
        }
    }

    #[test]
    fn oversized_native_output_is_rejected_without_workspace_changes() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(".test-bin")).unwrap();
        let fixture = root.path().join(".test-bin/pivan-harness");
        let source = "#!/usr/bin/env python3\nimport sys\nsys.stdin.read()\nsys.stdout.write('x' * (4 * 1024 * 1024 + 1))\n";
        std::fs::write(&fixture, source).unwrap();
        std::fs::set_permissions(&fixture, std::fs::Permissions::from_mode(0o755)).unwrap();
        let error = call(root.path(), Operation::Validate).unwrap_err();
        assert_eq!(
            error,
            "App operation output exceeded 4 MiB; reconcile effects before retry"
        );
        assert_eq!(std::fs::read_to_string(&fixture).unwrap(), source);
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn retention_cancellation_finishes_in_flight_child_and_returns_truthful_report() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(".test-bin")).unwrap();
        let fixture = root.path().join(".test-bin/pivan-harness");
        std::fs::write(&fixture, r#"#!/usr/bin/env python3
import json, os, pathlib, select, subprocess, sys
request = json.loads(sys.stdin.readline())
root = pathlib.Path(request['workspace'])
(root / 'started').write_text(f'{os.getpid()} parent {os.getppid()}')
subprocess.run([sys.executable, '-c', 'import time; time.sleep(0.2)'], check=True)
(root / 'finished').write_text('finished')
counts = dict.fromkeys(['deleted', 'skipped', 'failed', 'cancelled', 'eligible', 'retained', 'nonterminal'], 0)
counts['cancelled'] = int(bool(select.select([sys.stdin], [], [], 0)[0]))
result = {'schemaVersion': 1, 'workspace': str(root), 'applied': True, 'counts': counts, 'items': []}
print(json.dumps({'version': 1, 'id': request['id'], 'operation': request['operation'], 'ok': True, 'result': result, 'effects': ['task-local-resource-deletion', 'origin-branch-deletion'], 'error': None}))
"#).unwrap();
        std::fs::set_permissions(&fixture, std::fs::Permissions::from_mode(0o755)).unwrap();
        let cancelled = std::sync::Arc::new(AtomicBool::new(false));
        let signal = cancelled.clone();
        let marker = root.path().join("started");
        let trigger = thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(2);
            while !marker.exists() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(2));
            }
            assert!(marker.exists());
            signal.store(true, Ordering::Release);
        });
        let result = call_with_deadline(
            root.path(),
            Operation::RetentionSweep,
            Some(&cancelled),
            Some(Duration::from_secs(3)),
        )
        .unwrap_or_else(|error| {
            panic!(
                "{error}; owner {}",
                std::fs::read_to_string(root.path().join("started")).unwrap_or_default()
            )
        });
        trigger.join().unwrap();
        assert_eq!(result["counts"]["cancelled"], 1);
        let native: Value = serde_json::from_slice(
            &std::fs::read(
                root.path()
                    .join("tmp/.pivan-maintenance/retention-native-v1.json"),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(native["outcome"], "cancelled");
        assert!(root.path().join("finished").exists());
    }

    #[test]
    fn operations_express_mutation_intent_and_deadlines() {
        assert_eq!(
            Operation::CheckAndRepair.contract().0,
            "workspace.check-and-repair"
        );
        assert_eq!(
            Operation::ObserveRemoteCi {
                refresh_metadata: false
            }
            .contract()
            .0,
            "remote-ci.observe"
        );
        assert_eq!(
            Operation::ObserveRemoteCi {
                refresh_metadata: false
            }
            .contract()
            .1,
            json!({})
        );
        assert_eq!(
            Operation::ObserveRemoteCi {
                refresh_metadata: true
            }
            .contract()
            .1,
            json!({"refreshMetadata": true})
        );
        assert_eq!(Operation::Validate.contract().2, Duration::from_secs(10));
    }
}
