use super::*;

impl SessionIdState {
    pub(crate) fn has_rpc_session(&self, numeric_id: u32) -> bool {
        self.rpc_sessions
            .lock()
            .map(|sessions| sessions.contains_key(&numeric_id))
            .unwrap_or(false)
    }
}
