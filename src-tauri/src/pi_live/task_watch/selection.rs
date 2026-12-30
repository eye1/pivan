use super::{
    channel::{Message, Route},
    diagnostic, owns_conversation, schedule, Binding, EventLoopEmitter, InputHold,
    PiRpcSessionHandle, Queued, Sessions,
};
use pivan_domain::{
    pi_live::{input_readiness::idle_model, is_valid_thinking_level},
    task_authority::{StartModel, StartSelection},
};
use serde_json::{json, Value};
use std::{collections::HashMap, path::Path, sync::mpsc, time::Duration};
use tauri::Runtime;
use uuid::Uuid;

const RESPONSE_WAIT: Duration = Duration::from_secs(2);

#[cfg(test)]
#[path = "selection_tests.rs"]
mod tests;

type Handles = HashMap<String, PiRpcSessionHandle>;

#[derive(PartialEq, Eq)]
struct Settings {
    model: StartModel,
    level: String,
}

impl Settings {
    fn read(value: &Value, transcript: &str) -> Option<Self> {
        let data = value.get("data")?;
        if data.get("sessionFile")?.as_str()? != transcript {
            return None;
        }
        let model = data.get("model")?;
        let model = StartModel {
            provider: model.get("provider")?.as_str()?.into(),
            id: model.get("id")?.as_str()?.into(),
        };
        let level = data.get("thinkingLevel")?.as_str()?;
        (model.valid() && is_valid_thinking_level(level)).then(|| Self {
            model,
            level: level.into(),
        })
    }

    fn satisfies(&self, selection: &StartSelection, prior: &Self) -> bool {
        &self.model == selection.model.as_ref().unwrap_or(&prior.model)
            && selection
                .thinking_level
                .as_ref()
                .is_none_or(|level| level == &self.level)
    }

    fn model_label(&self) -> String {
        format!("{}/{}", self.model.provider, self.model.id)
    }

    fn label(&self) -> String {
        format!("{} (thinking {})", self.model_label(), self.level)
    }

    fn receipt(&self) -> Value {
        json!({"model":self.model_label(),"thinkingLevel":self.level})
    }
}

fn reported_state(
    observed: Option<&Settings>,
    prior: &Settings,
    requested: &StartSelection,
) -> &'static str {
    match observed {
        Some(actual) if actual.satisfies(requested, prior) => "switched",
        Some(actual) if actual == prior => "unchanged",
        Some(_) | None => "unknown",
    }
}

pub(super) struct Attempt {
    token: Uuid,
    caller: String,
    caller_binding: Binding,
    route: Route,
    target_binding: Binding,
    pid: u32,
    revision: u64,
    trace: Option<(String, String)>,
}

fn check_idle(handle: &PiRpcSessionHandle) -> Result<(), String> {
    if handle.notification.question {
        return Err("The target has an unanswered question".into());
    }
    if handle.task_watch.delivery.is_some()
        || !handle.task_watch.queued.is_empty()
        || handle.task_watch.restore_pending
    {
        return Err("The target has pending session input".into());
    }
    if let Some(reason) = handle
        .recovery
        .lock()
        .map_err(|error| error.to_string())?
        .selection_obstruction()
    {
        return Err(reason.into());
    }
    if handle.notification.busy || handle.notification.notification_turn {
        return Err("The target has an active turn".into());
    }
    Ok(())
}

impl Attempt {
    pub(super) fn reserve(
        handles: &mut Handles,
        caller: &str,
        caller_binding: Binding,
        message: &Message,
        selection: &StartSelection,
    ) -> Result<Self, String> {
        if !selection.valid_shape()
            || selection
                .thinking_level
                .as_deref()
                .is_some_and(|level| !is_valid_thinking_level(level))
        {
            return Err("Supply a valid provider/model or Pi thinking level".into());
        }
        let route = message.route(handles, caller, &caller_binding)?;
        let handle = handles
            .get_mut(&route.target)
            .ok_or("Target session no longer live")?;
        if handle.task_watch.input_hold != InputHold::None || handle.task_watch.launch_model_pending
        {
            return Err("The target has a pending startup prompt or settings selection".into());
        }
        check_idle(handle)?;
        let target_binding = handle
            .task_watch
            .binding()
            .ok_or("Target session identity is unavailable")?
            .clone();
        let trace = if route.key == "task" {
            let path = Path::new(&caller_binding.workspace).join(&route.reference);
            let identity = crate::task_successor::directory_identity(&path)?;
            Some((path.to_string_lossy().into_owned(), identity))
        } else {
            None
        };
        let token = Uuid::new_v4();
        handle.task_watch.input_hold = InputHold::InPlaceSelection(token);
        Ok(Self {
            token,
            caller: caller.into(),
            caller_binding,
            route,
            target_binding,
            pid: handle.child_pid,
            revision: handle.notification.command_revision,
            trace,
        })
    }

    fn target<'a>(&self, handles: &'a mut Handles) -> Result<&'a mut PiRpcSessionHandle, String> {
        handles
            .get_mut(&self.route.target)
            .filter(|handle| {
                handle.child_pid == self.pid
                    && owns_conversation(handle, &self.target_binding)
                    && handle.task_watch.input_hold == InputHold::InPlaceSelection(self.token)
            })
            .ok_or_else(|| "The target session changed or closed during selection".into())
    }

    fn checked<'a>(
        &self,
        handles: &'a mut Handles,
        message: &Message,
    ) -> Result<&'a mut PiRpcSessionHandle, String> {
        if !handles
            .get(&self.caller)
            .is_some_and(|handle| owns_conversation(handle, &self.caller_binding))
        {
            return Err("The coordinating conversation changed during selection".into());
        }
        if message
            .route(handles, &self.caller, &self.caller_binding)?
            .target
            != self.route.target
        {
            return Err("The task session route changed during selection".into());
        }
        let handle = self.target(handles)?;
        if handle.notification.command_revision != self.revision {
            return Err("Target input or settings changed while the switch was in progress".into());
        }
        check_idle(handle)?;
        Ok(handle)
    }

    fn exchange(
        &self,
        state: &Sessions,
        admission: Option<&Message>,
        command: &'static str,
        mut fields: Value,
        on_send: impl FnOnce(),
    ) -> Result<Value, String> {
        let id = format!("pivan-task-selection-{}", Uuid::new_v4());
        let object = fields.as_object_mut().ok_or("Invalid settings request")?;
        object.insert("id".into(), json!(&id));
        object.insert("type".into(), json!(command));
        let (sender, receiver) = mpsc::channel();
        {
            let mut handles = state
                .lock()
                .map_err(|error| format!("Task session registry unavailable: {error}"))?;
            if super::super::current_workspace_root()? != Path::new(&self.caller_binding.workspace)
            {
                return Err("The active workspace changed during selection".into());
            }
            let handle = match admission {
                Some(message) => self.checked(&mut handles, message)?,
                None => self.target(&mut handles)?,
            };
            handle.notification.wait_for_response(id.clone(), sender);
            on_send();
            if handle.write_stdin(&fields.to_string()).is_err() {
                handle.notification.forget_response(&id);
                return Err(format!("Could not write {command} to Pi"));
            }
        }
        match receiver.recv_timeout(RESPONSE_WAIT) {
            Ok(value)
                if value.get("command").and_then(Value::as_str) == Some(command)
                    && value.get("success").and_then(Value::as_bool) == Some(true) =>
            {
                Ok(value)
            }
            Ok(_) => Err(format!("Pi did not confirm {command}")),
            Err(_) => {
                if let Ok(mut handles) = state.lock() {
                    if let Some(handle) = handles
                        .get_mut(&self.route.target)
                        .filter(|handle| handle.child_pid == self.pid)
                    {
                        handle.notification.forget_response(&id);
                    }
                }
                Err(format!("Pi did not acknowledge {command} in time"))
            }
        }
    }

    fn before(
        &self,
        state: &Sessions,
        message: &Message,
        selection: &StartSelection,
    ) -> Result<Settings, String> {
        let probe = self.exchange(state, Some(message), "get_state", json!({}), || {})?;
        if idle_model(&probe, &self.target_binding.transcript).is_none() {
            return Err("Pi did not confirm that the target session is settled idle".into());
        }
        let prior = Settings::read(&probe, &self.target_binding.transcript)
            .ok_or("Pi did not report the target's current settings")?;
        if let Some(model) = &selection.model {
            let catalog = self.exchange(
                state,
                Some(message),
                "get_available_models",
                json!({}),
                || {},
            )?;
            let known = catalog
                .pointer("/data/models")
                .and_then(Value::as_array)
                .and_then(|items| {
                    items.iter().find(|item| {
                        item.get("provider").and_then(Value::as_str) == Some(&model.provider)
                            && item.get("id").and_then(Value::as_str) == Some(&model.id)
                    })
                })
                .ok_or("The requested model is not in this session's available catalog")?;
            if selection
                .thinking_level
                .as_deref()
                .is_some_and(|level| level != "off")
                && known.get("reasoning").and_then(Value::as_bool) == Some(false)
            {
                return Err("The requested model does not support that thinking level".into());
            }
        }
        if selection
            .model
            .as_ref()
            .is_none_or(|model| model == &prior.model)
        {
            self.check_level(state, message, selection)?;
        }
        Ok(prior)
    }

    fn check_level(
        &self,
        state: &Sessions,
        message: &Message,
        selection: &StartSelection,
    ) -> Result<(), String> {
        if let Some(level) = &selection.thinking_level {
            let levels = self.exchange(
                state,
                Some(message),
                "get_available_thinking_levels",
                json!({}),
                || {},
            )?;
            if !levels
                .pointer("/data/levels")
                .and_then(Value::as_array)
                .is_some_and(|levels| levels.iter().any(|entry| entry.as_str() == Some(level)))
            {
                return Err(
                    "The requested thinking level is unavailable for the active model".into(),
                );
            }
        }
        Ok(())
    }

    fn apply(
        &self,
        state: &Sessions,
        message: &Message,
        selection: &StartSelection,
        prior: &Settings,
        attempted: &mut bool,
    ) -> Result<Settings, String> {
        if let Some(model) = &selection.model {
            self.exchange(
                state,
                Some(message),
                "set_model",
                json!({"provider":model.provider,"modelId":model.id}),
                || *attempted = true,
            )?;
            if model != &prior.model {
                self.check_level(state, message, selection)?;
            }
        }
        if let Some(level) = &selection.thinking_level {
            self.exchange(
                state,
                Some(message),
                "set_thinking_level",
                json!({"level":level}),
                || *attempted = true,
            )?;
        }
        let read_back = self.exchange(state, Some(message), "get_state", json!({}), || {})?;
        let observed = Settings::read(&read_back, &self.target_binding.transcript)
            .ok_or("Pi did not confirm the effective settings")?;
        if !observed.satisfies(selection, prior)
            || idle_model(&read_back, &self.target_binding.transcript).is_none()
        {
            return Err(
                "Pi did not confirm the selected settings on a settled idle session".into(),
            );
        }
        let mut handles = state
            .lock()
            .map_err(|error| format!("Task session registry unavailable: {error}"))?;
        if super::super::current_workspace_root()? != Path::new(&self.caller_binding.workspace) {
            return Err("The active workspace changed before message delivery".into());
        }
        let yields = super::operator::answers_planner(&handles, &self.caller, &self.route.target)?;
        let handle = self.checked(&mut handles, message)?;
        if !handle.task_watch.enqueue(Queued::Message {
            sender: self.caller.clone(),
            text: message.text.clone(),
            duty: self.route.duty,
            yields,
        }) {
            return Err("The target inbox filled before the message could be queued".into());
        }
        Ok(observed)
    }

    pub(super) fn run<R: Runtime>(
        self,
        state: &Sessions,
        emitter: &EventLoopEmitter<R>,
        message: &Message,
        selection: &StartSelection,
    ) -> Value {
        let (mut receipt, notice) = self.outcome(state, message, selection);
        if let Some(mut notice) = notice {
            if self.record(&notice).is_err() {
                notice.push_str(" (task trace could not be saved)");
                if let Some(entries) = receipt.as_object_mut() {
                    entries.insert(
                        "traceWarning".into(),
                        json!("The task trace could not be saved."),
                    );
                }
            }
            if state
                .lock()
                .is_ok_and(|mut handles| self.target(&mut handles).is_ok())
            {
                diagnostic(emitter, &self.route.target, notice);
            }
        }
        if let Ok(mut handles) = state.lock() {
            if let Ok(handle) = self.target(&mut handles) {
                handle.task_watch.input_hold = InputHold::None;
            }
        }
        schedule(state, emitter, &self.route.target);
        receipt
    }

    fn outcome(
        &self,
        state: &Sessions,
        message: &Message,
        selection: &StartSelection,
    ) -> (Value, Option<String>) {
        let key = self.route.key;
        let reject = |reason: String| {
            (
                json!({"status":"rejected","message":reason, "delivery":"withheld", "sessionId":self.route.target,(key):self.route.reference}),
                None,
            )
        };
        let prior = match self.before(state, message, selection) {
            Ok(prior) => prior,
            Err(reason) => return reject(reason),
        };
        let mut attempted = false;
        match self.apply(state, message, selection, &prior, &mut attempted) {
            Ok(actual) => {
                let mut receipt = self.route.queued_receipt(false);
                receipt.insert("applied".into(), actual.receipt());
                (
                    Value::Object(receipt),
                    Some(format!(
                        "{} {} by {} {}; message queued.",
                        if actual.model == prior.model {
                            "Settings confirmed for"
                        } else {
                            "Model switched to"
                        },
                        actual.label(),
                        self.sender_kind(),
                        self.caller
                    )),
                )
            }
            Err(reason) if !attempted => reject(reason),
            Err(reason) => {
                let observed = self
                    .exchange(state, None, "get_state", json!({}), || {})
                    .ok()
                    .and_then(|value| Settings::read(&value, &self.target_binding.transcript));
                let status = reported_state(observed.as_ref(), &prior, selection);
                let detail = observed
                    .as_ref()
                    .map_or_else(|| "settings unavailable".into(), Settings::label);
                let notice = format!(
                    "{} {}: {status} — {detail}; message withheld.",
                    if self.route.duty {
                        "Duty session"
                    } else {
                        "Coordinator"
                    },
                    self.caller
                );
                let receipt = json!({"status":"rejected", "delivery":"withheld", "selectionStatus":status,
                    "observed":observed.as_ref().map(Settings::receipt),"message":format!("{reason}. {notice}"),
                    "sessionId":self.route.target,(key):self.route.reference});
                (receipt, Some(notice))
            }
        }
    }

    fn sender_kind(&self) -> &'static str {
        if self.route.duty {
            "duty session"
        } else {
            "coordinator"
        }
    }

    fn record(&self, notice: &str) -> Result<(), String> {
        let Some((task, identity)) = &self.trace else {
            return Ok(());
        };
        if crate::task_successor::directory_identity(Path::new(task))? != *identity {
            return Err("Task directory changed before recording selection".into());
        }
        let path = format!("{task}/trace.md");
        let before = crate::workspace_ops::read_workspace_file(path.clone())?;
        let now = chrono::Local::now().format("%Y-%m-%d %H:%M");
        let separator = if before.ends_with('\n') { "\n" } else { "\n\n" };
        let heading = if self.route.duty {
            "Duty"
        } else {
            "Coordinator"
        };
        let after = format!("{before}{separator}### {now} — {heading} selection\n\n- {notice}\n");
        crate::workspace_ops::write_workspace_file(path, after, Some(before))
    }
}
