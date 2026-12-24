#[path = "recovery/grouping.rs"]
mod grouping;
#[path = "recovery/work.rs"]
mod work;

use super::{PiRpcShellContextInput, RpcGlobalState};
use grouping::GroupingCapture;
use pivan_domain::{pi_history::PiSessionDisplayType, pi_live::measurement::Snapshot};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

pub(crate) type Shared = Arc<Mutex<LiveRecovery>>;
const REQUEST_PREFIX: &str = "pivan-recovery-";
const READ_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Default)]
struct RecoveryFlags {
    timing_closed: bool,
    partial_unavailable: bool,
    compacting: bool,
}

#[derive(Default)]
pub(crate) struct LiveRecovery {
    pub(super) connection: super::connection_recovery::SessionRecovery,
    pub(crate) workspace: Option<String>,
    pub(crate) context: Option<PiRpcShellContextInput>,
    pub(crate) cockpit_id: u32,
    pub(crate) sequence: u64,
    identity_epoch: u64,
    session_path: Option<String>,
    connection_model: Option<(String, String, Option<String>)>,
    connection_path: Option<String>,
    flags: RecoveryFlags,
    running: bool,
    work: pivan_domain::pi_live::work::Work,
    work_signal: Option<crate::keep_awake::SessionSignal>,
    grouping: GroupingCapture,
    grouping_reads: std::collections::VecDeque<(Option<String>, u64)>,
    pub(crate) timing: Arc<Mutex<super::timing_storage::TimingStore>>,
    partial: Option<Value>,
    tools: HashMap<String, Value>,
    question: Option<Value>,
    ui_prompt: bool,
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
    pub(crate) duty_epic_id: Option<String>,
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

    pub(crate) fn capture_launch_display(
        &mut self,
        display_type: Option<PiSessionDisplayType>,
        creator_epic_id: Option<String>,
    ) {
        self.grouping.display_type(display_type);
        if let (Some(PiSessionDisplayType::Creator), Some(epic_id), None) =
            (display_type, creator_epic_id, &self.context)
        {
            self.grouping.context(Some(epic_id), true);
        }
    }

    fn inventory_item(&self, session_id: &str, root: &str) -> Option<InventoryItem> {
        (self.workspace.as_deref() == Some(root) && self.cockpit_id != 0).then(|| InventoryItem {
            session_id: session_id.into(),
            cockpit_session_id: self.cockpit_id,
            context: self.context.clone(),
            duty_epic_id: None,
        })
    }

    fn invalidate_timing(&mut self) {
        self.identity_epoch = self.identity_epoch.saturating_add(1);
        self.connection.invalidate();
        self.connection_model = None;
        self.connection_path = None;
        self.session_path = None;
    }

    pub(crate) fn update_grouping_context(&mut self, context: Option<PiRpcShellContextInput>) {
        if self.context != context {
            self.connection.invalidate();
        }
        self.grouping.context(
            context.as_ref().and_then(|c| c.epic_id.clone()),
            context
                .as_ref()
                .is_some_and(|c| c.epic_id.is_some() || c.task_path.is_some()),
        );
        self.context = context;
        self.publish_grouping();
    }

    pub(crate) fn publish_grouping(&mut self) {
        if !self.flags.timing_closed {
            if let Some(workspace) = &self.workspace {
                self.grouping.publish(workspace);
            }
        }
    }

    pub(crate) fn close_timing(&mut self) {
        self.disconnect_work();
        self.flags.timing_closed = true;
        self.invalidate_timing();
        self.grouping.invalidate();
    }

    pub(super) fn project_grouping(&self, event: &mut pivan_domain::pi_live::PiRpcEvent) {
        self.grouping.project(event);
    }

    pub(crate) fn timing_binding(&self, path: &str) -> Result<(String, u64), String> {
        if self.flags.timing_closed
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

    pub(super) fn selection_obstruction(&self) -> Option<&'static str> {
        if self.flags.timing_closed || self.invalid.is_some() {
            Some("The target's current activity could not be confirmed")
        } else if self.flags.compacting {
            Some("The target is compacting its context")
        } else if self.question.is_some() || self.ui_prompt {
            Some("The target has an unanswered question")
        } else if !self.tools.is_empty() {
            Some("The target has a running tool")
        } else if self.running {
            Some("The target has an active turn")
        } else {
            None
        }
    }

    pub(super) fn connection_history(&self) -> Option<String> {
        if self.flags.timing_closed
            || self.running
            || self.connection_model.is_none()
            || self.connection_path != self.session_path
            || self.invalid.is_some()
            || self.question.is_some()
            || !self.tools.is_empty()
            || self.flags.compacting
        {
            return None;
        }
        self.session_path.clone()
    }

    pub(super) fn connection_lookup_host(&self) -> Option<String> {
        if self.connection_path != self.session_path || self.flags.timing_closed {
            return None;
        }
        self.connection_model.as_ref()?.2.clone()
    }

    pub(crate) fn command(&mut self, value: &Value) {
        self.connection.command(value);
        match value.get("type").and_then(Value::as_str).unwrap_or("") {
            "get_state" => {
                if self.grouping_reads.len() == 32 {
                    self.grouping_reads.pop_front();
                }
                self.grouping_reads.push_back((
                    value.get("id").and_then(Value::as_str).map(str::to_owned),
                    self.identity_epoch,
                ));
            }
            "prompt" | "steer" | "follow_up" | "bash" | "compact" => self.running = true,
            "extension_ui_response"
                if self.question.as_ref().is_some_and(|question| {
                    question.get("id").unwrap_or(&Value::Null)
                        == value.get("id").unwrap_or(&Value::Null)
                }) =>
            {
                self.question = None
            }
            "clone" | "fork" | "session_branch" => {
                self.invalidate_timing();
                let command = if value.get("type").and_then(Value::as_str) == Some("clone") {
                    "clone"
                } else {
                    "fork"
                };
                self.grouping
                    .copying(command, value.get("id").cloned().unwrap_or_default());
            }
            "switch_session" | "resume_session" | "new_session" | "navigate_tree" => {
                self.invalidate_timing();
                self.grouping.invalidate();
            }
            _ => {}
        }
        self.work_command(value);
    }

    pub(crate) fn observe_with_measurement(
        &mut self,
        mut value: Value,
        wire_bytes: usize,
        measurement: Option<Snapshot>,
    ) -> bool {
        self.connection.observe(&value);
        if value.get("type").and_then(Value::as_str) == Some("response") {
            self.grouping.response(&value);
        }
        if value.get("type").and_then(Value::as_str) == Some("response")
            && value.get("command").and_then(Value::as_str) == Some("get_state")
            && value.get("success").and_then(Value::as_bool) == Some(true)
        {
            let id = value.get("id").and_then(Value::as_str).map(str::to_owned);
            let epoch = self
                .grouping_reads
                .iter()
                .position(|(pending, _)| *pending == id)
                .and_then(|index| self.grouping_reads.remove(index))
                .map(|(_, epoch)| epoch);
            let path = value
                .pointer("/data/sessionFile")
                .and_then(Value::as_str)
                .filter(|path| path.starts_with('/') && path.len() <= 4096)
                .map(str::to_owned);
            let model = value.pointer("/data/model").and_then(connection_model);
            if epoch == Some(self.identity_epoch) && path.is_some() && model.is_some() {
                let binding_changed =
                    self.connection_path != path || self.connection_model != model;
                if (self.connection_path.is_some() && self.connection_path != path)
                    || (self.connection_model.is_some() && self.connection_model != model)
                {
                    self.connection.invalidate();
                }
                self.connection_path = path.clone();
                self.connection_model = model;
                if binding_changed {
                    self.connection.binding_observed();
                }
            }
            self.session_path = path;
            if epoch == Some(self.identity_epoch) && !self.flags.timing_closed {
                if let Some(workspace) = &self.workspace {
                    self.grouping.observe(workspace, self.session_path.clone());
                }
            }
        }
        if value.get("type").and_then(Value::as_str) == Some("response")
            && value
                .get("id")
                .and_then(Value::as_str)
                .is_some_and(|id| id.starts_with(REQUEST_PREFIX))
        {
            if self
                .waiter
                .as_ref()
                .is_some_and(|(id, _)| value.get("id").and_then(Value::as_str) == Some(id))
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
                    sender.send(result).ok();
                }
            }
            return true;
        }
        let interrupted = self.observe_work(&value);
        self.apply_event_type(&mut value, wire_bytes);
        self.publish_work(interrupted);
        false
    }
    fn apply_event_type(&mut self, value: &mut Value, wire_bytes: usize) {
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
                        self.flags.partial_unavailable = false;
                        self.partial = Some(message.take());
                    } else {
                        self.partial = None;
                        self.flags.partial_unavailable = true;
                    }
                }
            }
            "message_end"
                if value.pointer("/message/role").and_then(Value::as_str) == Some("assistant") =>
            {
                self.flags.partial_unavailable = false;
                self.partial = None;
            }
            "tool_execution_start" | "tool_execution_update" => {
                if let Some(id) = value.get("toolCallId").and_then(Value::as_str) {
                    if id.len() <= 512 && (self.tools.contains_key(id) || self.tools.len() < 64) {
                        self.tools.insert(id.into(), json!({"toolCallId":id, "toolName":value.get("toolName").and_then(Value::as_str).unwrap_or("").chars().take(256).collect::<String>()}));
                    } else {
                        self.invalid =
                            Some("Current tool state exceeds the bounded recovery window".into());
                    }
                }
            }
            "tool_execution_end" => {
                if let Some(id) = value.get("toolCallId").and_then(Value::as_str) {
                    self.tools.remove(id);
                }
            }
            "extension_ui_request"
                if matches!(
                    value["method"].as_str(),
                    Some("select" | "confirm" | "input" | "editor")
                ) =>
            {
                self.apply_question_event(value, wire_bytes);
            }
            "session_info_changed" => {
                self.name = value
                    .get("name")
                    .and_then(Value::as_str)
                    .map(|name| name.chars().take(1024).collect())
            }
            "ui_prompt_start" => self.ui_prompt = true,
            "ui_prompt_end" => {
                self.ui_prompt = false;
                self.question = None;
            }
            "compaction_start" => self.flags.compacting = true,
            "compaction_end" => {
                self.flags.compacting = false;
                if value.get("reason").and_then(Value::as_str) == Some("manual")
                    && value.get("willRetry").and_then(Value::as_bool) != Some(true)
                {
                    self.running = false;
                }
            }
            "agent_settled" => {
                self.running = false;
                self.tools.clear();
                self.partial = None;
                self.flags.partial_unavailable = false;
                self.question = None;
                self.invalid = None;
            }
            "response"
                if value.get("success").and_then(Value::as_bool) == Some(true)
                    && value.pointer("/data/cancelled").and_then(Value::as_bool) != Some(true)
                    && matches!(
                        value.get("command").and_then(Value::as_str),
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
                self.apply_session_navigation_response();
            }
            _ => {}
        }
    }
    fn apply_question_event(&mut self, value: &Value, wire_bytes: usize) {
        if wire_bytes <= 32_768 {
            if let pivan_domain::pi_live::PiRpcEvent::Question {
                id,
                method,
                title,
                options,
                message,
            } = super::wire::map_extension_ui_request_event(value)
            {
                self.question = Some(
                    json!({"id":id, "method":method, "title":title, "options":options, "message":message}),
                );
            }
        } else {
            self.invalid = Some("Outstanding question exceeds the bounded recovery window".into());
        }
    }

    fn apply_session_navigation_response(&mut self) {
        self.partial = None;
        self.flags.partial_unavailable = false;
        self.tools.clear();
        self.question = None;
        self.name = None;
        self.invalid = None;
        self.flags.compacting = false;
        self.running = false;
    }

    fn cut(&mut self, mut reply: Value) -> Result<Cut, String> {
        if let Some(error) = &self.invalid {
            return Err(error.clone());
        }
        if self.flags.partial_unavailable {
            return Err("Current assistant output exceeds the bounded recovery window".into());
        }
        if reply.get("success").and_then(Value::as_bool) != Some(true) {
            return Err("Live recovery read was refused; no work was replayed".into());
        }
        let data = reply.get_mut("data").map(Value::take).unwrap_or_default();
        match reply.get("command").and_then(Value::as_str) {
            Some("get_state")
                if data.get("sessionFile").is_some_and(Value::is_string)
                    && data.get("isStreaming").is_some_and(Value::is_boolean)
                    && data.get("isCompacting").is_some_and(Value::is_boolean)
                    && data
                        .get("pendingMessageCount")
                        .and_then(Value::as_u64)
                        .is_some() =>
            {
                self.running |= data.get("isStreaming").and_then(Value::as_bool) == Some(true)
                    || data
                        .get("pendingMessageCount")
                        .and_then(Value::as_u64)
                        .unwrap_or(0)
                        > 0;
                self.flags.compacting =
                    data.get("isCompacting").and_then(Value::as_bool) == Some(true);
            }
            Some("get_session_stats") if data.is_object() => {}
            Some("get_entries")
                if data
                    .get("entries")
                    .and_then(Value::as_array)
                    .is_some_and(|entries| {
                        entries.iter().all(|entry| {
                            entry.is_object()
                                && entry.get("type").is_some_and(Value::is_string)
                                && entry
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .is_some_and(|id| !id.is_empty() && id.len() <= 512)
                                && (entry.get("type").and_then(Value::as_str) != Some("message")
                                    || entry.pointer("/message/role").is_some_and(Value::is_string))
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
            compacting: self.flags.compacting,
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
        if let Some(mut item) = recovery.inventory_item(id, root) {
            item.duty_epic_id = handle.task_watch.duty_epic();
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
    supersede: bool,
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
            if !supersede && live.waiter.is_some() {
                return Err("Live attachment already has a correlated read in flight".into());
            }
            if let Some((_, tx)) = live.waiter.replace((id.clone(), sender)) {
                tx.send(Err("Live attachment was superseded".into())).ok();
            }
        }
        if let Err(error) = handle.send_raw(&json!({"type":command, "id":id}).to_string()) {
            recovery.lock().map_err(|e| e.to_string())?.waiter = None;
            return Err(error);
        }
        recovery
    };
    let received = receiver.recv_timeout(READ_TIMEOUT);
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
    let cut = received.map_err(|_e| "Live recovery snapshot timed out; no work was replayed")??;
    Ok((recovery, cut))
}

fn connection_model(model: &Value) -> Option<(String, String, Option<String>)> {
    Some((
        model.get("provider").and_then(Value::as_str)?.into(),
        model.get("id").and_then(Value::as_str)?.into(),
        super::connection_recovery::model_host(model),
    ))
}

pub(super) fn connection_inactive(
    state: &RpcGlobalState,
    session_id: &str,
    root: &str,
    identity: &Shared,
    history: &str,
) -> Result<bool, String> {
    let (owner, cut) = read_cut(state, session_id, root, "get_state", false, &|| Ok(()))?;
    let live = identity.lock().map_err(|e| e.to_string())?;
    let model = cut.data.get("model").and_then(connection_model);
    if model.is_none() || model != live.connection_model {
        return Err("Connection recovery model is unconfirmed".into());
    }
    if !Arc::ptr_eq(identity, &owner)
        || cut.identity_epoch != live.identity_epoch
        || cut.data.get("sessionFile").and_then(Value::as_str) != Some(history)
    {
        return Err("Connection recovery identity changed".into());
    }
    Ok(
        cut.data.get("isStreaming").and_then(Value::as_bool) == Some(false)
            && cut.data.get("isCompacting").and_then(Value::as_bool) == Some(false)
            && cut.data.get("pendingMessageCount").and_then(Value::as_u64) == Some(0)
            && cut.tools.is_empty()
            && cut.question.is_none()
            && !cut.compacting,
    )
}

pub(crate) fn attach(
    state: &RpcGlobalState,
    session_id: &str,
    root: &str,
    current: impl Fn() -> Result<(), String>,
) -> Result<Attachment, String> {
    let (identity, state_cut) = read_cut(state, session_id, root, "get_state", true, &current)?;
    let stats_cut = read_cut(state, session_id, root, "get_session_stats", true, &current).ok();
    let (recovery, mut cut) = read_cut(state, session_id, root, "get_entries", true, &current)?;
    if !Arc::ptr_eq(&identity, &recovery) || state_cut.identity_epoch != cut.identity_epoch {
        return Err("Live identity changed during attachment".into());
    }
    let stats = stats_cut.and_then(|(owner, stats)| {
        (Arc::ptr_eq(&owner, &recovery) && stats.identity_epoch == cut.identity_epoch).then(|| {
            json!({
                "sessionId": stats.data.get("sessionId").and_then(Value::as_str),
                "sessionFile": stats.data.get("sessionFile").and_then(Value::as_str),
                "cost": stats.data.get("cost").and_then(Value::as_f64),
                "tokens": {
                    "input": stats.data.pointer("/tokens/input").and_then(Value::as_f64),
                    "cacheRead": stats.data.pointer("/tokens/cacheRead").and_then(Value::as_f64),
                    "cacheWrite": stats.data.pointer("/tokens/cacheWrite").and_then(Value::as_f64),
                }
            })
        })
    });
    let mut runtime = state_cut.data;
    if let Some(name) = cut.name {
        runtime
            .as_object_mut()
            .ok_or("Missing live history path")?
            .insert("sessionName".into(), Value::String(name));
    }
    let path = runtime
        .get("sessionFile")
        .and_then(Value::as_str)
        .ok_or("Missing live history path")?;
    let Some(Value::Array(entries)) = cut.data.get_mut("entries").map(Value::take) else {
        return Err("Missing original history".into());
    };
    let mut history =
        crate::pi_history::load_recovery_activity(std::path::Path::new(path), entries)?;
    if let Some(range) = history
        .get_mut("activityRange")
        .and_then(Value::as_object_mut)
    {
        range.insert(
            "sessionId".into(),
            runtime.get("sessionId").cloned().unwrap_or_default(),
        );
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
#[path = "recovery/tests.rs"]
mod tests;

#[cfg(test)]
#[path = "recovery/test_support.rs"]
mod test_support;
