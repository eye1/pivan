use super::*;

impl StoredMeasurements {
    pub(super) fn observe(&mut self, value: &Value) {
        self.observe_at(value, elapsed_ms(self.clock));
    }
}
