use super::{LiveRecovery, PiRpcShellContextInput};
use crate::pi_session_grouping::{linked_brief, saved_grouping, LiveGrouping};
use pivan_domain::{pi_history::PiSessionDisplayType, pi_live::PiRpcEvent};
use serde_json::Value;
use std::path::Path;

pub(super) fn project_brief(
    data: &mut serde_json::Map<String, Value>,
    workspace: Option<&str>,
    path: &str,
) {
    let (brief, count) = workspace
        .and_then(|root| linked_brief(Path::new(path), Path::new(root)))
        .map_or((None, None), |(brief, count)| (Some(brief), count));
    data.insert("linkedBriefPath".into(), serde_json::json!(brief));
    if let Some(count) = count {
        data.insert("openQuestions".into(), count.into());
    } else {
        data.remove("openQuestions");
    }
}

impl LiveRecovery {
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

    pub(crate) fn epic_for(&self, workspace: &str, role: PiSessionDisplayType) -> Option<String> {
        let (kind, epic) = self.grouping.recovery_grouping().resolve(workspace)?;
        (kind == role).then_some(epic)
    }

    pub(crate) fn assistant_epic(&self, workspace: &str) -> Option<String> {
        self.grouping
            .recovery_grouping()
            .assistant(workspace)
            .map(|(_, epic)| epic)
    }

    pub(crate) fn publish_grouping(&mut self) {
        if !self.flags.timing_closed {
            if let Some(workspace) = &self.workspace {
                self.grouping.publish(workspace);
            }
        }
    }
}

struct CopyCommand {
    command: &'static str,
    id: Value,
    confirmed: bool,
}

#[derive(Default)]
pub(super) struct GroupingCapture {
    live: LiveGrouping,
    path: Option<String>,
    copy: Option<CopyCommand>,
    source_path: Option<String>,
}

pub(super) struct RecoveryGrouping {
    display_type: Option<PiSessionDisplayType>,
    epic: Option<Option<String>>,
    path: Option<String>,
}

impl RecoveryGrouping {
    pub(super) fn assistant(self, workspace: &str) -> Option<(PiSessionDisplayType, String)> {
        self.resolve(workspace)
            .filter(|(kind, _)| kind.is_assistant())
    }

    fn resolve(self, workspace: &str) -> Option<(PiSessionDisplayType, String)> {
        if let (Some(kind), Some(epic)) = (self.display_type, &self.epic) {
            return Some((kind, epic.clone()?));
        }
        let saved =
            saved_grouping(Path::new(self.path.as_deref()?), Path::new(workspace)).ok()??;
        Some((
            self.display_type.or(saved.display_type)?,
            self.epic.unwrap_or(saved.epic_id)?,
        ))
    }
}

impl GroupingCapture {
    pub(super) fn recovery_grouping(&self) -> RecoveryGrouping {
        let (display_type, epic) = self.live.recovery_context();
        RecoveryGrouping {
            display_type,
            epic,
            path: self.path.clone(),
        }
    }

    pub(super) fn display_type(&mut self, display_type: Option<PiSessionDisplayType>) {
        self.live.display_type(display_type);
    }

    pub(super) fn context(&mut self, epic: Option<String>, explicit: bool) {
        self.live.context(epic, explicit);
    }

    pub(super) fn invalidate(&mut self) {
        self.live.invalidate();
        self.path = None;
        self.copy = None;
        self.source_path = None;
    }

    pub(super) fn copying(&mut self, command: &'static str, id: Value) {
        if self.copy.is_some() {
            self.invalidate();
        }
        self.copy = Some(CopyCommand {
            command,
            id,
            confirmed: false,
        });
    }

    pub(super) fn response(&mut self, value: &Value) {
        if let Some(copy) = &mut self.copy {
            if value.get("command").and_then(Value::as_str) == Some(copy.command)
                && value.get("id").unwrap_or(&Value::Null) == &copy.id
            {
                if value.get("success").and_then(Value::as_bool) == Some(true)
                    && value.pointer("/data/cancelled").and_then(Value::as_bool) != Some(true)
                {
                    copy.confirmed = true;
                } else {
                    self.copy = None;
                }
            }
        }
    }

    pub(super) fn observe(&mut self, workspace: &str, path: Option<String>) {
        if let Some(copy) = &self.copy {
            let Some(target) = path.as_deref() else {
                return;
            };
            if !copy.confirmed
                || self
                    .path
                    .as_deref()
                    .is_some_and(|source| same_path(source, target))
            {
                return;
            }
            self.live.carry_to_copy(workspace, self.path.as_deref());
            if self.source_path.is_none() {
                self.source_path = self.path.clone();
            }
            self.copy = None;
        } else if self.path.is_some() && self.path != path {
            self.invalidate();
        }
        self.path = path;
        self.publish(workspace);
    }

    pub(super) fn publish(&mut self, workspace: &str) {
        if let (None, Some(path)) = (&self.copy, &self.path) {
            if let Err(error) = self.live.observe(workspace, path) {
                eprintln!("[session grouping] {error}");
            }
        }
    }

    pub(super) fn project(&self, workspace: Option<&str>, event: &mut PiRpcEvent) {
        let PiRpcEvent::Response {
            data,
            success: true,
            ..
        } = event
        else {
            return;
        };
        let Some(data) = data.as_object_mut() else {
            return;
        };
        data.remove("forkedFromSessionFile");
        data.remove("linkedBriefPath");
        data.remove("openQuestions");
        let path = data.get("sessionFile").and_then(Value::as_str);
        if path != self.path.as_deref() && self.copy.is_some() {
            data.remove("sessionFile");
            data.remove("sessionId");
        } else if let Some(path) = path.filter(|path| Some(*path) == self.path.as_deref()) {
            let path = path.to_owned();
            project_brief(data, workspace, &path);
            if let Some(source) = &self.source_path {
                data.insert(
                    "forkedFromSessionFile".into(),
                    Value::String(source.clone()),
                );
            }
        }
    }
}

fn same_path(source: &str, target: &str) -> bool {
    source == target
        || Path::new(source)
            .canonicalize()
            .ok()
            .zip(Path::new(target).canonicalize().ok())
            .is_some_and(|(source, target)| source == target)
}
