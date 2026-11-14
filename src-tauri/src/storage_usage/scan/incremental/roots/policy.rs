//! Bounded lifecycle hints affect priority, never admission or retention.
use super::{open_small, pin, read_small, Descriptor, Node, MAX_ROOTS};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
pub(super) const ACTIVE_AGE: i64 = 15 * 60_000;
pub(super) const UNKNOWN_AGE: i64 = 6 * 60 * 60_000;
pub(super) const CLOSED_AGE: i64 = 24 * 60 * 60_000;
pub(super) const FINAL_WINDOW: i64 = 30 * 60_000;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(super) enum Life {
    #[default]
    Unknown,
    Active,
    Closed(String),
}
#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct Policy {
    pub life: Life,
    pub final_episode: Option<String>,
    pub final_until: Option<i64>,
    pub selected: u64,
    pub dirty: bool,
}
impl Policy {
    pub(super) fn hint(&mut self, life: Life, now: i64) {
        if self.life == life {
            return;
        }
        match &life {
            Life::Closed(episode) => {
                if self.final_episode.as_ref() != Some(episode) {
                    self.final_episode = Some(episode.clone());
                    self.final_until = Some(now.saturating_add(FINAL_WINDOW));
                }
            }
            Life::Active => {
                self.final_until = None;
                self.final_episode = None;
            }
            Life::Unknown => (), // missing hints are not evidence of a reopen
        }
        // Lifecycle hints can add work, never consume an independent content
        // invalidation. Only a completed measurement clears that obligation.
        self.dirty |= matches!(life, Life::Active);
        self.life = life;
    }
    pub(super) fn age(&self) -> i64 {
        match self.life {
            Life::Unknown => UNKNOWN_AGE,
            Life::Active => ACTIVE_AGE,
            Life::Closed(_) => CLOSED_AGE,
        }
    }
    pub(super) fn complete(&mut self) {
        self.final_until = None;
        self.dirty = false;
    }
}

pub(super) fn task_life_cached(
    path: &Path,
    cache: &mut BTreeMap<PathBuf, (Node, Life)>,
    bytes: &mut usize,
) -> Option<Life> {
    let Some(file) = open_small(&path.join("checklist.md"), 64 * 1024) else {
        return Some(Life::Unknown);
    };
    let Ok(node) = Node::file(&file) else {
        return Some(Life::Unknown);
    };
    if let Some((old, life)) = cache.get(path) {
        if *old == node {
            return Some(life.clone());
        }
    }
    if *bytes < 64 * 1024 + 1 {
        return None;
    }
    let mut text = String::new();
    if file.take(64 * 1024 + 1).read_to_string(&mut text).is_err() || text.len() > 64 * 1024 {
        *bytes -= 64 * 1024 + 1;
        return Some(Life::Unknown);
    }
    *bytes -= text.len();
    let life = parse_life(&text);
    if cache.contains_key(path) || cache.len() < MAX_ROOTS {
        cache.insert(path.to_owned(), (node, life.clone()));
    }
    Some(life)
}
fn parse_life(text: &str) -> Life {
    let (status, _, _) = pivan_domain::task::metadata::parse_task_status(text);
    let Some(status) = status else {
        return Life::Unknown;
    };
    if pivan_domain::task::metadata::is_terminal_task_status(Some(&status)) {
        // Only canonical closure evidence identifies an episode. Undated or
        // malformed terminal tasks stay age-based, not repeatedly final-refreshed.
        let dates: Vec<_> = text
            .lines()
            .filter_map(|l| l.strip_prefix("**Closed at:** "))
            .collect();
        if dates.len() == 1 && dates[0].len() <= 128 {
            if let Ok(at) = chrono::DateTime::parse_from_rfc3339(dates[0]) {
                return Life::Closed(at.timestamp_millis().to_string());
            }
        }
        Life::Unknown
    } else if matches!(
        status.as_str(),
        "🟡 Not started" | "🟡 In progress" | "🔴 Blocked"
    ) {
        Life::Active
    } else {
        Life::Unknown
    }
}

/// Read the compatible existing Git-admin receipt, never its writer or Git
/// subprocesses. Every directory binding is physically checked; foreign/stale or
/// nonstandard registration falls back to age-based unknown ownership.
pub(super) fn worktree_task(desc: &Descriptor, workspace: &Path, repos: &Path) -> Option<PathBuf> {
    let pointer = read_small(&desc.path.join(".git"), 4096)?;
    let admin = PathBuf::from(pointer.trim().strip_prefix("gitdir: ")?);
    let relative = admin.strip_prefix(repos).ok()?;
    let parts: Vec<_> = relative.components().collect();
    if parts.len() != 4
        || parts[1].as_os_str() != ".git"
        || parts[2].as_os_str() != "worktrees"
        || parts.iter().any(|p| !matches!(p, Component::Normal(_)))
    {
        return None;
    }
    let registration = pin(&admin).ok()?;
    let registration_node = Node::file(&registration).ok()?;
    let back = read_small(&admin.join("gitdir"), 4096)?;
    if Path::new(back.trim()) != desc.path.join(".git") {
        return None;
    }
    let receipt = read_small(&admin.join("pivan-task-owner-v1.json"), 32 * 1024)?;
    let data: serde_json::Value = serde_json::from_str(&receipt).ok()?;
    let matches = |value: &serde_json::Value, node: Node| {
        let Some(v) = value.as_array() else {
            return false;
        };
        v.len() == 4
            && v[0].as_u64().is_some() // Historical device numbers are renumbered by the OS.
            && v[1].as_u64() == Some(node.inode)
            && v[2].as_u64() == Some(libc::S_IFDIR as u64)
            && match node.birth {
                Some([s, ns]) => v[3]
                    .as_f64()
                    .is_some_and(|n| (n - (s as f64 + ns as f64 / 1e9)).abs() < 0.00001),
                None => v[3].is_null(),
            }
    };
    if data["schemaVersion"] != 1
        || data["exclusive"] != true
        || data["workspace"].as_str() != workspace.to_str()
        || !matches(&data["identity"], desc.identity)
        || !matches(&data["registration"], registration_node)
        || !matches(
            &data["workspaceIdentity"],
            Node::file(&pin(workspace).ok()?).ok()?,
        )
    {
        return None;
    }
    let task = Path::new(data["task"].as_str()?);
    let components: Vec<_> = task.components().collect();
    if components.len() != 3
        || components[0].as_os_str() != "epics"
        || components
            .iter()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let task = workspace.join(task);
    if !matches(&data["taskIdentity"], Node::file(&pin(&task).ok()?).ok()?) {
        return None;
    }
    Some(task)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn final_episode_expires_persists_and_reopen_rearms() {
        let mut p = Policy::default();
        p.hint(Life::Closed("one".into()), 10);
        let until = p.final_until;
        p.hint(Life::Closed("one".into()), 20);
        assert_eq!(p.final_until, until);
        let bytes = serde_json::to_vec(&p).unwrap();
        let mut p: Policy = serde_json::from_slice(&bytes).unwrap();
        p.complete();
        p.hint(Life::Closed("one".into()), 30);
        assert_eq!(p.final_until, None);
        p.hint(Life::Unknown, 31);
        p.hint(Life::Closed("one".into()), 32);
        assert_eq!(p.final_until, None);
        assert!(matches!(
            parse_life("## Status: gibberish\n"),
            Life::Unknown
        ));
        assert_eq!(
            parse_life("## Status: ✅ Done\n**Closed at:** 2026-01-01T01:00:00+01:00\n"),
            Life::Closed("1767225600000".into())
        );
        assert_eq!(
            parse_life("## Status: ✅ Done\n**Closed at:** 2026-01-01T00:00:00Z\n"),
            Life::Closed("1767225600000".into())
        );
        p.hint(Life::Active, 40);
        p.hint(Life::Closed("two".into()), 50);
        assert_eq!(p.final_until, Some(50 + FINAL_WINDOW));
    }
}
