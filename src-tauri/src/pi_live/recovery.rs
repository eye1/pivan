//! Attach-only observations for a surviving native handle. Never a replay journal.
use super::{PiRpcShellContextInput, RpcGlobalState};
use pivan_domain::pi_live::measurement::Snapshot;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

pub(crate) type Shared = Arc<Mutex<LiveRecovery>>;
const REQUEST_PREFIX: &str = "pivan-recovery-";

#[derive(Default)]
pub(crate) struct LiveRecovery {
    pub(crate) workspace: Option<String>,
    pub(crate) context: Option<PiRpcShellContextInput>,
    pub(crate) cockpit_id: u32,
    pub(crate) sequence: u64,
    identity_epoch: u64,
    session_path: Option<String>,
    timing_closed: bool,
    grouping: crate::pi_session_grouping::LiveGrouping,
    grouping_path: Option<String>,
    grouping_reads: std::collections::VecDeque<(Option<String>, u64)>,
    pub(crate) timing: Arc<Mutex<super::timing_storage::TimingStore>>,
    partial: Option<Value>,
    partial_unavailable: bool,
    tools: HashMap<String, Value>,
    question: Option<Value>,
    compacting: bool,
    running: bool,
    name: Option<String>,
    invalid: Option<String>,
    waiter: Option<(String, mpsc::SyncSender<Result<Cut, String>>)>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InventoryItem {
    pub(crate) session_id: String,
    pub(crate) cockpit_session_id: u32,
    pub(crate) context: Option<PiRpcShellContextInput>,
}

struct Cut {
    measurement: Option<Snapshot>,
    sequence: u64,
    identity_epoch: u64,
    data: Value,
    partial: Option<Value>,
    tools: Vec<Value>,
    question: Option<Value>,
    compacting: bool,
    running: bool,
    name: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Attachment {
    tool_boundary_guard_enabled: Option<bool>,
    measurement: Option<Snapshot>,
    stats: Option<Value>,
    sequence: u64,
    runtime: Value,
    history: Value,
    partial: Option<Value>,
    tools: Vec<Value>,
    question: Option<Value>,
    compacting: bool,
    running: bool,
}

impl LiveRecovery {
    pub(crate) fn new(
        workspace: String,
        cockpit_id: u32,
        context: Option<PiRpcShellContextInput>,
    ) -> Self {
        let mut live = Self {
            workspace: Some(workspace),
            cockpit_id,
            context,
            ..Default::default()
        };
        live.update_grouping_context(live.context.clone());
        live
    }

    pub(crate) fn capture_display_type(
        &mut self,
        display_type: Option<pivan_domain::pi_history::PiSessionDisplayType>,
    ) {
        self.grouping.display_type(display_type);
    }

    fn inventory_item(&self, session_id: &str, root: &str) -> Option<InventoryItem> {
        (self.workspace.as_deref() == Some(root) && self.cockpit_id != 0).then(|| InventoryItem {
            session_id: session_id.into(),
            cockpit_session_id: self.cockpit_id,
            context: self.context.clone(),
        })
    }

    pub(crate) fn invalidate_timing(&mut self) {
        self.identity_epoch = self.identity_epoch.saturating_add(1);
        self.session_path = None;
        self.grouping.invalidate();
        self.grouping_path = None;
    }

    pub(crate) fn update_grouping_context(&mut self, context: Option<PiRpcShellContextInput>) {
        self.grouping.context(
            context.as_ref().and_then(|c| c.epic_id.clone()),
            context
                .as_ref()
                .is_some_and(|c| c.epic_id.is_some() || c.task_path.is_some()),
        );
        self.context = context;
        self.publish_grouping();
    }

    fn publish_grouping(&mut self) {
        if !self.timing_closed {
            if let (Some(workspace), Some(path)) = (&self.workspace, &self.grouping_path) {
                if let Err(error) = self.grouping.observe(workspace, path) {
                    eprintln!("[session grouping] {error}");
                }
            }
        }
    }

    pub(crate) fn close_timing(&mut self) {
        self.timing_closed = true;
        self.invalidate_timing();
    }

    pub(crate) fn timing_binding(&self, path: &str) -> Result<(String, u64), String> {
        if self.timing_closed
            || path.len() > 4096
            || !path.starts_with('/')
            || self.session_path.as_deref() != Some(path)
        {
            return Err("Timing target is not the observed live saved session".into());
        }
        Ok((
            self.workspace
                .clone()
                .ok_or("Timing workspace unavailable")?,
            self.identity_epoch,
        ))
    }

    pub(crate) fn command(&mut self, value: &Value) {
        match value["type"].as_str().unwrap_or("") {
            "get_state" => {
                if self.grouping_reads.len() == 32 {
                    self.grouping_reads.pop_front();
                }
                self.grouping_reads
                    .push_back((value["id"].as_str().map(str::to_owned), self.identity_epoch));
            }
            "prompt" | "steer" | "follow_up" | "bash" | "compact" => self.running = true,
            "extension_ui_response"
                if self
                    .question
                    .as_ref()
                    .is_some_and(|question| question["id"] == value["id"]) =>
            {
                self.question = None
            }
            "switch_session" | "resume_session" | "new_session" | "clone" | "fork"
            | "session_branch" | "navigate_tree" => {
                // Attempts invalidate an in-flight read; failed/cancelled switches do not
                // erase current facts. No filesystem baseline or inferred identity.
                self.invalidate_timing();
            }
            _ => {}
        }
    }

    /// Consume only our private read replies. Late/superseded replies never broadcast
    /// their original-history body to frontend listeners or a second retention owner.
    #[cfg(test)]
    pub(crate) fn observe(&mut self, value: Value, wire_bytes: usize) -> bool {
        self.observe_with_measurement(value, wire_bytes, None)
    }

    pub(crate) fn observe_with_measurement(
        &mut self,
        mut value: Value,
        wire_bytes: usize,
        measurement: Option<Snapshot>,
    ) -> bool {
        if value["type"] == "response"
            && value["command"] == "get_state"
            && value["success"] == true
        {
            let id = value["id"].as_str().map(str::to_owned);
            let epoch = self
                .grouping_reads
                .iter()
                .position(|(pending, _)| *pending == id)
                .and_then(|index| self.grouping_reads.remove(index))
                .map(|(_, epoch)| epoch);
            self.session_path = value["data"]["sessionFile"]
                .as_str()
                .filter(|path| path.starts_with('/') && path.len() <= 4096)
                .map(str::to_owned);
            if epoch == Some(self.identity_epoch) {
                if self.grouping_path.is_some() && self.grouping_path != self.session_path {
                    self.grouping.invalidate();
                }
                self.grouping_path = self.session_path.clone();
                self.publish_grouping();
            }
        }
        if value["type"] == "response"
            && value["id"]
                .as_str()
                .is_some_and(|id| id.starts_with(REQUEST_PREFIX))
        {
            if self
                .waiter
                .as_ref()
                .is_some_and(|(id, _)| value["id"].as_str() == Some(id))
            {
                if let Some((_, sender)) = self.waiter.take() {
                    let result = if wire_bytes > 32 * 1_048_576 {
                        Err("Original history exceeds the bounded attachment snapshot".into())
                    } else {
                        self.cut(value).map(|mut cut| {
                            cut.measurement = measurement;
                            cut
                        })
                    };
                    let _ = sender.send(result);
                }
            }
            return true;
        }
        match value["type"].as_str().unwrap_or("") {
            "agent_start" | "turn_start" => self.running = true,
            "message_update" => {
                let message = if value.get("message").is_some() {
                    value.get_mut("message")
                } else {
                    value.pointer_mut("/assistantMessageEvent/partial")
                };
                if let Some(message) = message {
                    if wire_bytes <= 1_048_576 {
                        self.partial_unavailable = false;
                        self.partial = Some(message.take());
                    } else {
                        self.partial = None;
                        self.partial_unavailable = true;
                    }
                }
            }
            "message_end" if value["message"]["role"] == "assistant" => {
                self.partial_unavailable = false;
                self.partial = None;
            }
            "tool_execution_start" | "tool_execution_update" => {
                if let Some(id) = value["toolCallId"].as_str() {
                    if id.len() <= 512 && (self.tools.contains_key(id) || self.tools.len() < 64) {
                        self.tools.insert(id.into(), json!({"toolCallId":id, "toolName":value["toolName"].as_str().unwrap_or("").chars().take(256).collect::<String>()}));
                    } else {
                        self.invalid =
                            Some("Current tool state exceeds the bounded recovery window".into());
                    }
                }
            }
            "tool_execution_end" => {
                if let Some(id) = value["toolCallId"].as_str() {
                    self.tools.remove(id);
                }
            }
            "extension_ui_request"
                if matches!(
                    value["method"].as_str(),
                    Some("select" | "confirm" | "input" | "editor")
                ) =>
            {
                if wire_bytes <= 32_768 {
                    if let pivan_domain::pi_live::PiRpcEvent::Question {
                        id,
                        method,
                        title,
                        options,
                        message,
                    } = super::wire::map_extension_ui_request_event(&value)
                    {
                        self.question = Some(
                            json!({"id":id, "method":method, "title":title, "options":options, "message":message}),
                        );
                    }
                } else {
                    self.invalid =
                        Some("Outstanding question exceeds the bounded recovery window".into());
                }
            }
            "session_info_changed" => {
                self.name = value["name"]
                    .as_str()
                    .map(|name| name.chars().take(1024).collect())
            }
            "ui_prompt_end" => self.question = None,
            "compaction_start" => self.compacting = true,
            "compaction_end" => {
                self.compacting = false;
                if value["reason"] == "manual" && value["willRetry"] != true {
                    self.running = false;
                }
            }
            "agent_settled" => {
                self.running = false;
                self.tools.clear();
                self.partial = None;
                self.partial_unavailable = false;
                self.question = None;
                self.invalid = None;
            }
            "response"
                if value["success"] == true
                    && value["data"]["cancelled"] != true
                    && matches!(
                        value["command"].as_str(),
                        Some(
                            "switch_session"
                                | "resume_session"
                                | "new_session"
                                | "clone"
                                | "fork"
                                | "session_branch"
                                | "navigate_tree"
                        )
                    ) =>
            {
                self.partial = None;
                self.partial_unavailable = false;
                self.tools.clear();
                self.question = None;
                self.name = None;
                self.invalid = None;
                self.compacting = false;
                self.running = false;
            }
            _ => {}
        }
        false
    }

    fn cut(&mut self, mut reply: Value) -> Result<Cut, String> {
        if let Some(error) = &self.invalid {
            return Err(error.clone());
        }
        if self.partial_unavailable {
            return Err("Current assistant output exceeds the bounded recovery window".into());
        }
        if reply["success"] != true {
            return Err("Live recovery read was refused; no work was replayed".into());
        }
        let data = reply["data"].take();
        match reply["command"].as_str() {
            Some("get_state")
                if data["sessionFile"].is_string()
                    && data["isStreaming"].is_boolean()
                    && data["isCompacting"].is_boolean()
                    && data["pendingMessageCount"].as_u64().is_some() =>
            {
                self.running |= data["isStreaming"] == true
                    || data["pendingMessageCount"].as_u64().unwrap_or(0) > 0;
                self.compacting = data["isCompacting"] == true;
            }
            Some("get_session_stats") if data.is_object() => {}
            Some("get_entries")
                if data["entries"].as_array().is_some_and(|entries| {
                    entries.iter().all(|entry| {
                        entry.is_object()
                            && entry["type"].is_string()
                            && entry["id"]
                                .as_str()
                                .is_some_and(|id| !id.is_empty() && id.len() <= 512)
                            && (entry["type"] != "message" || entry["message"]["role"].is_string())
                    })
                }) => {}
            _ => return Err("Live recovery snapshot is incomplete".into()),
        }
        Ok(Cut {
            measurement: None,
            sequence: self.sequence,
            identity_epoch: self.identity_epoch,
            data,
            partial: self.partial.clone(),
            tools: self.tools.values().cloned().collect(),
            question: self.question.clone(),
            compacting: self.compacting,
            running: self.running,
            name: self.name.clone(),
        })
    }
}

pub(crate) fn inventory(state: &RpcGlobalState, root: &str) -> Result<Vec<InventoryItem>, String> {
    let handles = state.0.lock().map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for (id, handle) in handles.iter() {
        let recovery = handle.recovery.lock().map_err(|e| e.to_string())?;
        if let Some(item) = recovery.inventory_item(id, root) {
            items.push(item);
        }
    }
    items.sort_by_key(|item| item.cockpit_session_id);
    Ok(items)
}

fn read_cut(
    state: &RpcGlobalState,
    session_id: &str,
    root: &str,
    command: &str,
    current: &impl Fn() -> Result<(), String>,
) -> Result<(Shared, Cut), String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = format!("{REQUEST_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let (sender, receiver) = mpsc::sync_channel(1);
    let recovery = {
        let mut handles = state.0.lock().map_err(|e| e.to_string())?;
        let handle = handles
            .get_mut(session_id)
            .ok_or("Live session ended before attachment")?;
        let recovery = handle.recovery.clone();
        {
            let mut live = recovery.lock().map_err(|e| e.to_string())?;
            current()?;
            if live.workspace.as_deref() != Some(root) {
                return Err("Foreign live session".into());
            }
            if let Some((_, previous)) = live.waiter.replace((id.clone(), sender)) {
                let _ = previous.send(Err("Live attachment was superseded".into()));
            }
        }
        if let Err(error) = handle.send_raw(&json!({"type":command, "id":id}).to_string()) {
            recovery.lock().map_err(|e| e.to_string())?.waiter = None;
            return Err(error);
        }
        recovery
    };
    let received = receiver.recv_timeout(Duration::from_secs(5));
    {
        let mut live = recovery.lock().map_err(|e| e.to_string())?;
        if live
            .waiter
            .as_ref()
            .is_some_and(|(pending, _)| pending == &id)
        {
            live.waiter = None;
        }
    }
    current()?;
    let cut = received.map_err(|_| "Live recovery snapshot timed out; no work was replayed")??;
    Ok((recovery, cut))
}

pub(crate) fn attach(
    state: &RpcGlobalState,
    session_id: &str,
    root: &str,
    current: impl Fn() -> Result<(), String>,
) -> Result<Attachment, String> {
    let (identity, state_cut) = read_cut(state, session_id, root, "get_state", &current)?;
    // Optional component: a failed stats read must not discard history/live recovery.
    let stats_cut = read_cut(state, session_id, root, "get_session_stats", &current).ok();
    // Pinned Pi get_entries snapshots original SessionManager entries in a synchronous
    // command turn, including unflushed messages and fork/branch history. get_messages
    // is model context and must never stand in for original history.
    let (recovery, mut cut) = read_cut(state, session_id, root, "get_entries", &current)?;
    if !Arc::ptr_eq(&identity, &recovery) || state_cut.identity_epoch != cut.identity_epoch {
        return Err("Live identity changed during attachment".into());
    }
    let stats = stats_cut.and_then(|(owner, stats)| {
        (Arc::ptr_eq(&owner, &recovery) && stats.identity_epoch == cut.identity_epoch).then(|| {
            json!({
                "sessionId": stats.data["sessionId"].as_str(),
                "sessionFile": stats.data["sessionFile"].as_str(),
                "cost": stats.data["cost"].as_f64(),
                "tokens": {
                    "input": stats.data["tokens"]["input"].as_f64(),
                    "cacheRead": stats.data["tokens"]["cacheRead"].as_f64(),
                    "cacheWrite": stats.data["tokens"]["cacheWrite"].as_f64(),
                }
            })
        })
    });
    let mut runtime = state_cut.data;
    if let Some(name) = cut.name {
        runtime["sessionName"] = Value::String(name);
    }
    let path = runtime["sessionFile"]
        .as_str()
        .ok_or("Missing live history path")?;
    let Value::Array(entries) = cut.data["entries"].take() else {
        return Err("Missing original history".into());
    };
    let mut history =
        crate::pi_history::load_recovery_activity(std::path::Path::new(path), entries)?;
    // get_entries contains original entries but no session header. Its correlated
    // get_state identity supplies provenance without reading a second history source.
    if history["activityRange"].is_object() {
        history["activityRange"]["sessionId"] = runtime["sessionId"].clone();
    }
    current()?;
    let handles = state.0.lock().map_err(|e| e.to_string())?;
    if !handles
        .get(session_id)
        .is_some_and(|handle| Arc::ptr_eq(&handle.recovery, &recovery))
        || recovery.lock().map_err(|e| e.to_string())?.identity_epoch != cut.identity_epoch
    {
        return Err("Live session ended or changed during attachment".into());
    }
    let tool_boundary_guard_enabled = handles
        .get(session_id)
        .and_then(|handle| handle.tool_boundary_guard.as_ref())
        .map(|guard| {
            guard
                .lock()
                .map(|guard| guard.enabled())
                .map_err(|e| e.to_string())
        })
        .transpose()?;
    Ok(Attachment {
        tool_boundary_guard_enabled,
        measurement: cut.measurement,
        stats,
        sequence: cut.sequence,
        runtime,
        history,
        partial: cut.partial,
        tools: cut.tools,
        question: cut.question,
        compacting: cut.compacting,
        running: cut.running,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grouping_uses_current_correlated_identity_and_rejects_switch_close_and_no_task_erasure() {
        let _env = crate::test_support::env_guard();
        let temp = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(temp.path());
        let workspace = temp.path().canonicalize().unwrap();
        std::fs::create_dir_all(workspace.join("epics/E0007-seven")).unwrap();
        std::fs::create_dir_all(workspace.join("epics/E0005-five")).unwrap();
        let path = workspace.join("saved.jsonl");
        std::fs::write(
            &path,
            format!(
                "{}\n",
                json!({"type":"session", "id":"saved", "cwd":workspace})
            ),
        )
        .unwrap();
        let context = |epic: &str| {
            Some(PiRpcShellContextInput {
                epic_id: Some(epic.into()),
                ..Default::default()
            })
        };
        let mut live = LiveRecovery::new(workspace.to_str().unwrap().into(), 7, context("E0007"));
        live.capture_display_type(Some(
            pivan_domain::pi_history::PiSessionDisplayType::Creator,
        ));
        let reply = |id: &str| json!({"type":"response", "command":"get_state", "id":id, "success":true, "data":{"sessionFile":path}});
        live.command(&json!({"type":"get_state", "id":"before"}));
        live.command(&json!({"type":"fork"}));
        live.update_grouping_context(context("E0005"));
        observe(&mut live, reply("before"));
        assert!(crate::pi_session_grouping::read(&path, &workspace)
            .unwrap()
            .is_none());
        live.capture_display_type(Some(pivan_domain::pi_history::PiSessionDisplayType::Epic));
        live.command(&json!({"type":"get_state", "id":"current"}));
        observe(&mut live, reply("current"));
        assert_eq!(
            crate::pi_session_grouping::read(&path, &workspace)
                .unwrap()
                .unwrap()["epicId"],
            "E0005"
        );
        let mut resumed = LiveRecovery::new(workspace.to_str().unwrap().into(), 8, None);
        resumed.update_grouping_context(None);
        resumed.command(&json!({"type":"get_state", "id":"resume"}));
        observe(&mut resumed, reply("resume"));
        assert_eq!(
            crate::pi_session_grouping::read(&path, &workspace)
                .unwrap()
                .unwrap()["epicId"],
            "E0005"
        );
        assert_eq!(
            crate::pi_session_grouping::read(&path, &workspace)
                .unwrap()
                .unwrap()["displayType"],
            "epic"
        );
        // A later explicit context change on Resume must not erase the saved type.
        resumed.update_grouping_context(context("E0007"));
        assert_eq!(
            crate::pi_session_grouping::read(&path, &workspace)
                .unwrap()
                .unwrap()["displayType"],
            "epic"
        );
        let switched = workspace.join("unannounced.jsonl");
        std::fs::copy(&path, &switched).unwrap();
        live.command(&json!({"type":"get_state", "id":"unannounced"}));
        observe(
            &mut live,
            json!({"type":"response", "command":"get_state", "id":"unannounced", "success":true, "data":{"sessionFile":switched}}),
        );
        assert!(crate::pi_session_grouping::read(&switched, &workspace)
            .unwrap()
            .is_none());
        live.close_timing();
        live.update_grouping_context(context("E0005"));
        live.command(&json!({"type":"get_state", "id":"closed"}));
        observe(&mut live, reply("closed"));
        assert_eq!(
            crate::pi_session_grouping::read(&path, &workspace)
                .unwrap()
                .unwrap()["epicId"],
            "E0007"
        );
    }

    fn observe(live: &mut LiveRecovery, value: Value) {
        let bytes = value.to_string().len();
        live.observe(value, bytes);
    }
    fn snapshot(command: &str, data: Value) -> Value {
        json!({"type":"response", "command":command, "success":true, "data":data})
    }

    #[test]
    fn original_entry_cut_carries_the_sampled_native_summary_without_replaying_it() {
        let mut live = LiveRecovery::new("/fixture".into(), 24, None);
        live.sequence = 20;
        let mut measurements = pivan_domain::pi_live::measurement::Measurements::default();
        measurements.start(10);
        measurements.finish(20, Some(12.0), true);
        let numeric = measurements.snapshot(20);
        let (sender, receiver) = mpsc::sync_channel(1);
        live.waiter = Some(("pivan-recovery-numeric".into(), sender));
        let reply = json!({"type":"response", "id":"pivan-recovery-numeric", "command":"get_entries", "success":true, "data":{"entries":[]}});
        assert!(live.observe_with_measurement(reply, 200, Some(numeric.clone())));
        let cut = receiver.recv().unwrap().unwrap();
        assert_eq!(cut.sequence, 20);
        let sampled = cut.measurement.unwrap();
        assert_eq!(sampled.sequence, numeric.sequence);
        assert_eq!(sampled.call_statistics.summary.calls, 1);
        assert_eq!(sampled.call_statistics.summary.output_tokens_sum, 12.0);
        assert_eq!(live.sequence, 20);
    }

    #[test]
    fn current_question_and_settlement_are_not_replayed_from_earlier_runtime_state() {
        let mut live = LiveRecovery::new("/fixture".into(), 24, None);
        live.command(&json!({"type":"prompt"}));
        observe(
            &mut live,
            json!({"type":"extension_ui_request", "id":"question-one", "method":"confirm", "message":"Choose"}),
        );
        let state = live.cut(snapshot("get_state", json!({"sessionFile":"/fixture/history", "isStreaming":true, "isCompacting":false, "pendingMessageCount":0}))).unwrap();
        assert!(state.running);
        assert_eq!(state.question.unwrap()["message"], "Choose");
        observe(&mut live, json!({"type":"agent_end"}));
        assert!(live.running);
        observe(&mut live, json!({"type":"agent_settled"}));
        let history = live
            .cut(snapshot("get_entries", json!({"entries":[]})))
            .unwrap();
        assert!(!history.running);
        assert!(history.question.is_none());
    }

    #[test]
    fn first_unflushed_original_message_does_not_require_a_history_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("not-yet-flushed.jsonl");
        let history = crate::pi_history::load_recovery_activity(&path, vec![json!({"type":"message", "id":"user-one", "message":{"role":"user", "content":"pending user", "timestamp":1}})]).unwrap();
        assert!(history.to_string().contains("pending user"));
        assert!(!path.exists());
    }

    #[test]
    fn branch_identity_attempts_fence_in_flight_reads_but_leave_failed_switch_facts() {
        let mut live = LiveRecovery::new("/fixture".into(), 24, None);
        observe(
            &mut live,
            json!({"type":"extension_ui_request", "id":"one", "method":"confirm", "message":"Choose"}),
        );
        live.command(&json!({"type":"fork", "entryId":"other"}));
        assert_eq!(live.identity_epoch, 1);
        observe(
            &mut live,
            json!({"type":"response", "command":"fork", "success":false}),
        );
        assert!(live.question.is_some());
        observe(
            &mut live,
            json!({"type":"response", "command":"fork", "success":true, "data":{"cancelled":false}}),
        );
        assert!(live.question.is_none());
        assert!(live
            .cut(snapshot("get_entries", json!({"entries":[]})))
            .is_ok());
    }

    #[test]
    fn inventory_keeps_exact_current_workspace_identities_and_rejects_unknown_scope() {
        let live = LiveRecovery::new(
            "/A".into(),
            24,
            Some(PiRpcShellContextInput {
                task_path: Some("/A/epics/E0001/T0001-test".into()),
                ..Default::default()
            }),
        );
        let item = live.inventory_item("existing-rpc", "/A").unwrap();
        assert_eq!(
            (item.session_id.as_str(), item.cockpit_session_id),
            ("existing-rpc", 24)
        );
        assert_eq!(
            item.context.unwrap().task_path.as_deref(),
            Some("/A/epics/E0001/T0001-test")
        );
        assert!(live.inventory_item("existing-rpc", "/B").is_none());
        assert!(LiveRecovery::default()
            .inventory_item("unknown", "/A")
            .is_none());
        let state = RpcGlobalState(Arc::new(Mutex::new(HashMap::new())));
        assert!(inventory(&state, "/A").unwrap().is_empty());
        assert!(attach(&state, "closed-rpc", "/A", || Ok(())).is_err());
    }

    #[test]
    fn private_snapshot_size_limit_fails_without_retaining_or_broadcasting_history() {
        let mut live = LiveRecovery::default();
        let (sender, receiver) = mpsc::sync_channel(1);
        live.waiter = Some(("pivan-recovery-size".into(), sender));
        assert!(live.observe(json!({"type":"response", "id":"pivan-recovery-size", "command":"get_entries", "success":true, "data":{"entries":[]}}), 32 * 1_048_576 + 1));
        assert!(receiver.recv().unwrap().is_err());
        assert!(live.waiter.is_none());
    }

    #[test]
    fn malformed_original_entries_do_not_become_successful_empty_history() {
        let mut live = LiveRecovery::default();
        assert!(live
            .cut(snapshot("get_entries", json!({"entries":[42]})))
            .is_err());
        assert!(live
            .cut(snapshot(
                "get_entries",
                json!({"entries":[{"type":"message", "id":"missing-message"}]})
            ))
            .is_err());
    }

    #[test]
    fn manual_compaction_end_and_settlement_release_only_current_retention() {
        let mut live = LiveRecovery::default();
        live.command(&json!({"type":"compact"}));
        observe(
            &mut live,
            json!({"type":"compaction_start", "reason":"manual"}),
        );
        assert!(live.running && live.compacting);
        observe(
            &mut live,
            json!({"type":"compaction_end", "reason":"manual", "willRetry":false}),
        );
        assert!(!live.running && !live.compacting);
        live.observe(json!({"type":"message_update", "message":{}}), 1_048_577);
        assert!(live
            .cut(snapshot("get_entries", json!({"entries":[]})))
            .is_err());
        observe(&mut live, json!({"type":"agent_settled"}));
        assert!(live
            .cut(snapshot("get_entries", json!({"entries":[]})))
            .is_ok());
    }

    #[test]
    fn private_history_replies_are_consumed_even_after_document_disposal() {
        let mut live = LiveRecovery::default();
        assert!(live.observe(json!({"type":"response", "id":"pivan-recovery-old", "command":"get_entries", "success":true, "data":{"entries":[]}}), 100));
        assert!(!live.observe(json!({"type":"response", "id":"operator-query", "command":"get_entries", "success":true, "data":{"entries":[]}}), 100));
    }
}
