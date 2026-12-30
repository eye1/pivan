use super::{
    evidence::NativeStart, read, resume_binding, retention, valid_id, verify_done_target,
    verify_target, write, Attempt, Channel, CoordinatorAuthority, CoordinatorGrant, LiveOwner,
    Request, ResolveHistory,
};
use super::{models, refusal_timing::with_refusal_timing};
use pivan_application::task_authority::start;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::pi_live::task_watch::Role;
use pivan_domain::task_authority::EarlierWorker;
use serde_json::{json, Map, Value};
use std::{fs, path::Path, time::SystemTime};

enum Claim {
    Attempt(Box<Attempt>),
    LiveSession { task: String, owner: LiveOwner },
}

fn live_session_outcome(task: &str, owner: &LiveOwner) -> Value {
    let held = if owner.role.is_side_session() {
        format!(
            "already has a {} session on this task; use task-message --role {}",
            owner.role.label(),
            owner.role.label()
        )
    } else {
        "already owns this task; use task-message".into()
    };
    json!({
        "status":"live-session", "taskPath":task,
        "sessionId":owner.session_id, "role":owner.role,
        "message":format!("Session {} {held} to contact it. No session was launched.", owner.session_id)
    })
}

fn collect_pending_starts(
    directory: &Path,
    workspace: &Path,
    attempts: &std::collections::BTreeMap<String, Attempt>,
) -> Result<Value, String> {
    let mut requests = Vec::new();
    let entries = fs::read_dir(directory)
        .inspect_err(|e| {
            eprintln!(
                "[task-start] read dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start channel unavailable")?
        .filter(|entry| {
            !entry.as_ref().is_ok_and(|entry| {
                models::record_limit(&entry.file_name().to_string_lossy()).is_some()
            })
        })
        .take(260)
        .collect::<Result<Vec<_>, _>>()
        .inspect_err(|e| {
            eprintln!(
                "[task-start] iter dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start channel unreadable")?;
    if entries.len() >= 260 {
        return Err("Task-start request capacity reached".into());
    }
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(id) = name
            .strip_prefix("request-")
            .and_then(|s| s.strip_suffix(".json"))
            .filter(|id| valid_id(id))
        {
            if !attempts.contains_key(id) && !directory.join(format!("outcome-{id}.json")).exists()
            {
                requests.push(json!({"id":id,"workspaceRoot":workspace}));
            }
        }
    }
    Ok(json!(requests))
}

impl Channel {
    fn read_request(&self, id: &str) -> Result<Request, String> {
        if !valid_id(id) {
            return Err("Invalid task-start request identity".into());
        }
        serde_json::from_value(read(&self.directory.join(format!("request-{id}.json")))?)
            .inspect_err(|e| {
                eprintln!(
                    "[task-start] parse request schema: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Invalid task-start request schema".into())
    }

    fn check_request_evidence(
        &self,
        request: &Request,
        id: &str,
        coordinator: Option<&CoordinatorGrant>,
    ) -> Result<(), String> {
        start::validate_request(
            &NativeStart::new(&self.context.workspace_root, &self.directory),
            request,
            id,
            &self.messages,
            coordinator,
        )
    }

    fn validate_claim_request(
        &mut self,
        id: &str,
        workspace: &Path,
        watch: Option<&dyn CoordinatorAuthority>,
    ) -> Result<Claim, String> {
        if self.attempts.len() >= 64 {
            return Err("Task-start attempt capacity reached".to_string());
        }
        let request = self.read_request(id)?;
        let coordinator = if request.coordinator_grant_id.is_some() {
            Some(
                watch
                    .ok_or("This session's conversation changed; nothing was started")?
                    .authorize(&request)?,
            )
        } else if self.delegation_only {
            return Err("The previous conversation's operator-message authority ended".into());
        } else {
            None
        };
        self.check_request_evidence(&request, id, coordinator.as_ref())?;
        if coordinator.is_none()
            && self.attempts.values().any(|a| {
                a.request.operator_message_id == request.operator_message_id
                    && a.request.target == request.target
                    && a.request.action == request.action
                    && a.request.snapshot == request.snapshot
            })
        {
            return Err(
                "This message/target/action was already consumed; inspect remaining attempts"
                    .into(),
            );
        }
        if coordinator.is_none()
            && (request.action == "start" || request.side_session_action().is_some())
        {
            if let Some(watch) = watch {
                watch.check_named(&request.target)?;
            }
        }
        let mut evidence = NativeStart::new(workspace, &self.directory);
        let check_scope = |task: &str| watch.ok_or("No live coordinator")?.check_scope(task);
        if coordinator.is_some() {
            evidence.scope_check = Some(&check_scope);
        }
        let earlier_worker = watch
            .filter(|_| request.action == "start")
            .and_then(|watch| watch.earlier_worker(&request.target));
        let owner = if let Some(action) = request.side_session_action() {
            start::apply_request(&evidence, &request)?;
            watch
                .ok_or("This conversation is no longer live; nothing was launched")?
                .live_side_session(&request.target, action)
        } else if coordinator.is_some()
            && earlier_worker.is_none()
            && matches!(request.action.as_str(), "start" | "resume")
        {
            watch.and_then(|watch| watch.live_owner(&request.target))
        } else {
            None
        };
        if let Some(owner) = owner {
            return Ok(Claim::LiveSession {
                task: request.target,
                owner,
            });
        }
        let resume = if request.side_session_action().is_some() {
            None
        } else {
            start::apply_request(&evidence, &request)?
        };
        let status = if request.action == "start"
            || request.side_session_action().is_some()
            || resume.is_some()
        {
            "claimed"
        } else {
            "applied"
        };
        Ok(Claim::Attempt(Box::new(Attempt {
            earlier_worker,
            request,
            coordinator,
            resume,
            status: status.into(),
            launch_identity: None,
        })))
    }

    fn claim_request(
        &mut self,
        workspace: &Path,
        id: &str,
        watch: Option<&dyn CoordinatorAuthority>,
    ) -> Result<Option<Value>, String> {
        let outcome = self.directory.join(format!("outcome-{id}.json"));
        if self.attempts.contains_key(id) || outcome.exists() {
            return Ok(Some(json!({"status":"already-consumed"})));
        }
        let result = match self.validate_claim_request(id, workspace, watch) {
            Ok(Claim::Attempt(attempt)) => {
                self.attempts.insert(id.into(), *attempt);
                return Ok(None);
            }
            Ok(Claim::LiveSession { task, owner }) => live_session_outcome(&task, &owner),
            Err(message) => {
                let mut rejected = Map::from_iter([
                    ("status".into(), json!("rejected")),
                    ("message".into(), json!(message)),
                ]);
                if let Ok(request) = self.read_request(id) {
                    rejected.insert("taskPath".into(), json!(request.target));
                    if request.action != "start" {
                        rejected.insert("action".into(), json!(request.action));
                    }
                }
                Value::Object(rejected)
            }
        };
        write(&outcome, &result)?;
        Ok(Some(with_refusal_timing(
            result,
            &self.directory.join(format!("request-{id}.json")),
            SystemTime::now(),
        )))
    }

    pub(crate) fn operation(
        &mut self,
        workspace: &Path,
        operation: &str,
        id: Option<&str>,
        outcome: Option<&str>,
    ) -> Result<Value, String> {
        self.operation_with_watch(workspace, operation, id, outcome, None, |_| Ok(()))
    }

    pub(crate) fn operation_with_watch(
        &mut self,
        workspace: &Path,
        operation: &str,
        id: Option<&str>,
        outcome: Option<&str>,
        watch: Option<&dyn CoordinatorAuthority>,
        subscribe: impl FnOnce(&[&str]) -> Result<(), String>,
    ) -> Result<Value, String> {
        if self.flags.invalidated || workspace != self.context.workspace_root {
            return if operation == "pending" {
                Ok(json!([]))
            } else {
                Err("Task-start origin/workspace changed; no automatic replay".into())
            };
        }
        if operation == "pending" {
            return collect_pending_starts(&self.directory, workspace, &self.attempts);
        }
        let id = id
            .filter(|id| valid_id(id))
            .ok_or("Invalid task-start request identity")?;
        let already_started = self
            .attempts
            .get(id)
            .is_some_and(|attempt| attempt.status == "started");
        if operation == "claim" {
            if let Some(result) = self.claim_request(workspace, id, watch)? {
                return Ok(result);
            }
        } else if operation == "verify" {
            let attempt = self.attempts.get(id).ok_or("Request has no native claim")?;
            let request = self.read_request(id)?;
            self.check_request_evidence(&request, id, attempt.coordinator.as_ref())?;
            if attempt.status != "claimed" || request != attempt.request {
                return Err("Task-start request changed or already consumed".into());
            }
            if let Some(resume) = &attempt.resume {
                if resume_binding(workspace, &attempt.request.target)? != *resume {
                    return Err("The retained worker changed before Resume".into());
                }
            } else if request.side_session_action().is_some() {
                verify_done_target(workspace, &attempt.request.target)?;
            } else {
                verify_target(workspace, &attempt.request.target)?;
            }
        } else if operation == "finish" {
            let attempt = self
                .attempts
                .get_mut(id)
                .ok_or("Request has no native claim")?;
            let mut evidence = NativeStart::new(workspace, &self.directory);
            if let Some(action) = attempt.request.side_session_action() {
                evidence.live_side_session = watch
                    .and_then(|watch| watch.live_side_session(&attempt.request.target, action))
                    .map(|owner| owner.session_id);
            }
            start::finish(&evidence, attempt, outcome)?;
        } else {
            return Err("Unsupported task-start operation".into());
        }
        let attempt = self.attempts.get(id).ok_or("Unknown task-start attempt")?;
        let mut result = json!({"status":attempt.status,"taskPath":attempt.request.target,"launchIdentity":attempt.launch_identity});
        let fields = result.as_object_mut().ok_or("Invalid task-start outcome")?;
        if let Some(coordinator) = &attempt.coordinator {
            fields.insert("coordinator".into(), json!(coordinator));
        }
        if attempt.resume.is_some() {
            fields.insert("action".into(), json!("resume"));
        } else if attempt.request.side_session_action().is_some() {
            fields.insert("action".into(), json!(attempt.request.action));
        }
        if let Some(selection) = &attempt.request.selection {
            fields.insert(
                "selection".into(),
                serde_json::to_value(selection).map_err(|e| e.to_string())?,
            );
        }
        if !attempt.request.no_subscribe
            && !self.flags.invalidated
            && ((operation == "claim"
                && attempt.request.action == "approve-chain"
                && attempt.status == "applied")
                || (operation == "finish" && !already_started && attempt.status == "started"))
        {
            let targets =
                if attempt.request.action == "approve-chain" && attempt.coordinator.is_some() {
                    attempt
                        .request
                        .snapshot
                        .iter()
                        .map(|member| member.task_path.as_str())
                        .collect()
                } else {
                    vec![attempt.request.target.as_str()]
                };
            if let Err(message) = subscribe(&targets) {
                fields.insert("subscriptionWarning".into(), json!(message));
            }
        }
        write(&self.directory.join(format!("outcome-{id}.json")), &result)?;
        if let ("claim", Some(text), Some(fields)) = (
            operation,
            &attempt.request.review_request,
            result.as_object_mut(),
        ) {
            fields.insert("reviewRequest".into(), json!(text));
        }
        Ok(result)
    }

    pub(crate) fn operator_named(&self, id: &str) -> bool {
        self.attempts
            .get(id)
            .is_some_and(|attempt| attempt.coordinator.is_none())
    }

    pub(crate) fn coordinator_choices_pending(&self, id: &str) -> bool {
        self.attempts.get(id).is_none_or(|attempt| {
            attempt.coordinator.is_some() && attempt.request.selection.is_some()
        })
    }

    pub(crate) fn earlier_worker(&self, id: &str, target: &str) -> Option<EarlierWorker> {
        self.attempts
            .get(id)
            .filter(|attempt| {
                !self.flags.invalidated
                    && attempt.status == "claimed"
                    && attempt.request.target == target
            })
            .and_then(|attempt| attempt.earlier_worker.clone())
    }

    pub(crate) fn check_launch_role(&self, id: &str, role: Role) -> Result<(), String> {
        let attempt = self.attempts.get(id).ok_or("Unknown operator intent")?;
        let matches = match attempt.request.side_session_action() {
            Some(action) => action == role.label(),
            None => role == Role::Implementation,
        };
        if matches {
            Ok(())
        } else {
            Err("Launch role does not match the authorized task-start action".into())
        }
    }

    pub(crate) fn launch<T>(
        &mut self,
        id: &str,
        target: &str,
        rpc: &str,
        session: &str,
        resolve_history: ResolveHistory,
        spawn: impl FnOnce(&retention::Lease) -> Result<T, String>,
    ) -> Result<T, String> {
        if self.flags.invalidated {
            return Err("Task-start consent invalidated".into());
        }
        let request = self.read_request(id)?;
        let admitted = self.attempts.get(id).ok_or("Unknown operator intent")?;
        self.check_request_evidence(&request, id, admitted.coordinator.as_ref())?;
        let attempt = self.attempts.get_mut(id).ok_or("Unknown operator intent")?;
        let mut evidence = NativeStart::new(&self.context.workspace_root, &self.directory);
        evidence.resolve_history = Some(resolve_history);
        start::launch(&evidence, attempt, &request, target, rpc, session, || {
            spawn(&self.lease)
        })
    }
}
