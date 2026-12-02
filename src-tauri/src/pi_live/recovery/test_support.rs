use super::*;

impl LiveRecovery {
    pub(crate) fn observe(&mut self, value: Value, wire_bytes: usize) -> bool {
        self.observe_with_measurement(value, wire_bytes, None)
    }
}
