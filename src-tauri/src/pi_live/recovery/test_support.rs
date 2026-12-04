use super::*;

const _: () = assert!(READ_TIMEOUT.as_nanos() == 5_000_000_000);

impl LiveRecovery {
    pub(in crate::pi_rpc_ops) fn disconnect_fixture_read(&mut self) {
        self.waiter = None;
    }

    pub(crate) fn observe(&mut self, value: Value, wire_bytes: usize) -> bool {
        self.observe_with_measurement(value, wire_bytes, None)
    }
}
