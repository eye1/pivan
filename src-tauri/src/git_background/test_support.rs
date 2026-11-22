use super::*;

impl Runtime {
    pub(crate) fn snapshot(&self) -> Snapshot {
        self.lock_state().snapshot.clone()
    }
}
