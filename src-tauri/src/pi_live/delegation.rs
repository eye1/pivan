use super::{RpcGlobalState, SharedStartChannel};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub(crate) const MAX_ORIGINS: usize = 16;

#[derive(Default)]
pub(crate) struct Renewal {
    generation: u64,
    outstanding: VecDeque<(&'static str, u64)>,
    pub(crate) origins: Vec<SharedStartChannel>,
}

impl Renewal {
    pub(crate) fn sent(&mut self, wire_kind: &'static str) {
        self.generation = self.generation.saturating_add(1);
        if self.outstanding.len() == MAX_ORIGINS {
            self.outstanding.pop_front();
        }
        self.outstanding.push_back((wire_kind, self.generation));
    }

    pub(crate) fn settled(&mut self, value: &Value) -> Option<(u64, bool)> {
        if value["type"] != "response" {
            return None;
        }
        let command = value["command"].as_str()?;
        if !super::commands::IDENTITY_WIRE_KINDS.contains(&command) {
            return None;
        }
        let (kind, generation) = self.outstanding.pop_front()?;
        if kind != command {
            self.outstanding.clear();
            return None;
        }
        self.is_current(generation)
            .then(|| (generation, value["success"] == true))
    }

    pub(crate) fn is_current(&self, generation: u64) -> bool {
        self.generation == generation && self.outstanding.is_empty()
    }
}

fn runtime_root() -> PathBuf {
    std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(crate::harness_runtime::INSTALLED_HARNESS_RUNTIME))
}

pub(crate) fn renew(
    state: &Arc<Mutex<HashMap<String, super::PiRpcSessionHandle>>>,
    session_id: &str,
    generation: u64,
    current: SharedStartChannel,
    workspace: &Path,
) -> Result<(), String> {
    let fresh = {
        let channel = current.lock().map_err(|e| e.to_string())?;
        if !channel.is_invalidated() {
            return Ok(());
        }
        channel.renew_delegation(workspace, &runtime_root())?
    };
    let mut sessions = state.lock().map_err(|e| e.to_string())?;
    let Some(handle) = sessions.get_mut(session_id) else {
        return Ok(());
    };
    if !handle.delegation.is_current(generation)
        || !handle
            .start_channel
            .as_ref()
            .is_some_and(|channel| Arc::ptr_eq(channel, &current))
    {
        return Ok(());
    }
    if handle.delegation.origins.len() >= MAX_ORIGINS {
        return Err("Delegation origin bound reached; use New AI Session → Create task".into());
    }
    current
        .lock()
        .map_err(|e| e.to_string())?
        .link_successor(&fresh.directory)?;
    handle.delegation.origins.push(current);
    handle.start_channel = Some(Arc::new(Mutex::new(fresh)));
    Ok(())
}

impl RpcGlobalState {
    pub(crate) fn creator_channel(
        &self,
        session: &str,
        request_id: &str,
    ) -> Result<SharedStartChannel, String> {
        if !pivan_domain::task_authority::creation::valid_id(request_id) {
            return Err("Invalid creator request ID".into());
        }
        let channels: Vec<_> = {
            let sessions = self.0.lock().map_err(|e| e.to_string())?;
            let handle = sessions
                .get(session)
                .ok_or("Creator caller session is no longer live; inspect retained session")?;
            handle
                .delegation
                .origins
                .iter()
                .chain(handle.start_channel.iter())
                .cloned()
                .collect()
        };
        let mut found = None;
        for channel in channels {
            let holds = channel
                .lock()
                .map_err(|e| e.to_string())?
                .directory
                .join(format!("create-request-{request_id}.json"))
                .exists();
            if holds && found.replace(channel).is_some() {
                return Err(
                    "Creator request ID is ambiguous across origins; inspect retained records"
                        .into(),
                );
            }
        }
        found.ok_or_else(|| "Creator request not found in this caller's origins".into())
    }
}

#[cfg(test)]
#[path = "delegation/tests.rs"]
mod tests;
