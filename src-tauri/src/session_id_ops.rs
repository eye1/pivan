use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

#[derive(Default)]
pub(crate) struct SessionIdState {
    next_id: AtomicU32,
    /// RPC session mapping: numeric cockpit session ID → UUID string.
    rpc_sessions: Mutex<HashMap<u32, String>>,
}

impl SessionIdState {
    /// Register an RPC session with a new numeric cockpit session ID.
    pub(crate) fn register_rpc_session(&self, uuid: &str) -> u32 {
        let numeric_id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        if let Ok(mut sessions) = self.rpc_sessions.lock() {
            sessions.insert(numeric_id, uuid.to_string());
        }
        numeric_id
    }

    /// Roll back only this attempted registration, never an incumbent with the same UUID.
    pub(crate) fn remove_rpc_registration(&self, numeric_id: u32, uuid: &str) {
        if let Ok(mut sessions) = self.rpc_sessions.lock() {
            if sessions.get(&numeric_id).is_some_and(|value| value == uuid) {
                sessions.remove(&numeric_id);
            }
        }
    }

    /// Remove an RPC session by its UUID.
    pub(crate) fn remove_rpc_session(&self, uuid: &str) {
        if let Ok(mut sessions) = self.rpc_sessions.lock() {
            sessions.retain(|_, v| v != uuid);
        }
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
