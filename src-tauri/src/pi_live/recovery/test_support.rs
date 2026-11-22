use super::*;

impl LiveRecovery {
    /// Consume only our private read replies. Late/superseded replies never broadcast
    /// their original-history body to frontend listeners or a second retention owner.
    pub(crate) fn observe(&mut self, value: Value, wire_bytes: usize) -> bool {
        self.observe_with_measurement(value, wire_bytes, None)
    }
}
