//! Same-process UI checkpoint. It carries prior intent, never execution authority.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Position {
    pub scroll_top: f64,
    pub cursor_line: u32,
    pub cursor_column: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Recent {
    pub path: String,
    pub source: RecentSource,
    pub position: Option<Position>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum RecentSource {
    Project,
    TaskArtifact,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Surface {
    Kanban,
    Editor,
    Cockpit,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Checkpoint {
    pub schema_version: u32,
    pub epic_id: Option<String>,
    pub task_path: Option<String>,
    pub session_id: Option<String>,
    pub surface: Surface,
    pub recents: Vec<Recent>,
}

impl Checkpoint {
    pub fn validate(&self) -> Result<(), &'static str> {
        let valid_string = |value: &str| {
            !value.is_empty() && value.len() <= 4096 && !value.chars().any(char::is_control)
        };
        if self.schema_version != 1
            || self.recents.len() > 20
            || [&self.epic_id, &self.task_path, &self.session_id]
                .into_iter()
                .flatten()
                .any(|value| !valid_string(value))
        {
            return Err("Unsupported or oversized frontend checkpoint");
        }
        let mut paths = std::collections::HashSet::new();
        for recent in &self.recents {
            if !valid_string(&recent.path) || !paths.insert(&recent.path) {
                return Err("Invalid or duplicate recent path");
            }
            if let Some(position) = &recent.position {
                if !position.scroll_top.is_finite()
                    || position.scroll_top < 0.0
                    || position.scroll_top > 1_000_000_000.0
                    || position.cursor_line == 0
                    || position.cursor_column == 0
                {
                    return Err("Invalid recent position");
                }
            }
        }
        Ok(())
    }
}

/// One checkpoint, not a workspace catalog or a session store. Root changes discard it.
#[derive(Default)]
pub struct CheckpointOwner {
    document: u64,
    workspace_epoch: u64,
    workspace: Option<String>,
    revision: u64,
    checkpoint: Option<Checkpoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lease {
    pub document: u64,
    pub workspace_epoch: u64,
}

impl CheckpointOwner {
    pub fn document_started(&mut self) {
        self.document = self.document.saturating_add(1);
        self.revision = 0;
    }

    pub fn workspace_changed(&mut self, root: Option<String>) {
        if self.workspace != root {
            self.workspace = root;
            self.workspace_epoch = self.workspace_epoch.saturating_add(1);
            self.checkpoint = None;
            self.revision = 0;
        }
    }

    pub fn read(&self) -> (Lease, Option<Checkpoint>) {
        (self.lease(), self.checkpoint.clone())
    }

    fn lease(&self) -> Lease {
        Lease {
            document: self.document,
            workspace_epoch: self.workspace_epoch,
        }
    }

    pub fn workspace_matches(&self, root: &str) -> bool {
        self.workspace.as_deref() == Some(root)
    }

    pub fn current(&self, lease: &Lease) -> bool {
        self.workspace.is_some() && *lease == self.lease()
    }

    pub fn write(
        &mut self,
        lease: &Lease,
        revision: u64,
        checkpoint: Checkpoint,
    ) -> Result<(), &'static str> {
        checkpoint.validate()?;
        if !self.current(lease) || revision <= self.revision {
            return Err("Stale frontend checkpoint");
        }
        self.checkpoint = Some(checkpoint);
        self.revision = revision;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn checkpoint() -> Checkpoint {
        Checkpoint {
            schema_version: 1,
            epic_id: Some("E0001".into()),
            task_path: None,
            session_id: Some("same-live-worker".into()),
            surface: Surface::Editor,
            recents: vec![Recent {
                path: "/fixture/readme.md".into(),
                source: RecentSource::Project,
                position: Some(Position {
                    scroll_top: 42.0,
                    cursor_line: 7,
                    cursor_column: 3,
                }),
            }],
        }
    }

    #[test]
    fn fresh_document_keeps_intent_but_fresh_native_owner_is_blank() {
        let mut owner = CheckpointOwner::default();
        owner.workspace_changed(Some("A".into()));
        owner.document_started();
        let (old, _) = owner.read();
        owner.write(&old, 1, checkpoint()).unwrap();
        owner.document_started();
        assert_eq!(owner.read().1, Some(checkpoint()));
        assert!(owner.write(&old, 2, checkpoint()).is_err());
        assert!(CheckpointOwner::default().read().1.is_none());
    }

    #[test]
    fn workspace_round_trip_and_out_of_order_writes_never_restore_old_intent() {
        let mut owner = CheckpointOwner::default();
        owner.workspace_changed(Some("A".into()));
        let (old, _) = owner.read();
        owner.write(&old, 2, checkpoint()).unwrap();
        assert!(owner.write(&old, 1, checkpoint()).is_err());
        owner.workspace_changed(Some("B".into()));
        owner.workspace_changed(Some("A".into()));
        assert!(owner.write(&old, 3, checkpoint()).is_err());
        assert!(owner.read().1.is_none());
    }

    #[test]
    fn rejects_oversized_duplicate_invalid_and_unknown_metadata() {
        let mut value = checkpoint();
        value.recents.push(value.recents[0].clone());
        assert!(value.validate().is_err());
        value.recents.pop();
        value.recents[0].position.as_mut().unwrap().scroll_top = f64::NAN;
        assert!(value.validate().is_err());
        let mut json = serde_json::to_value(checkpoint()).unwrap();
        json["draft"] = serde_json::json!("must not persist");
        assert!(serde_json::from_value::<Checkpoint>(json).is_err());
    }
}
