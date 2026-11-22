use super::*;

impl StoredMeasurements {
    pub(super) fn observe(&mut self, value: &Value) {
        self.observe_at(value, self.clock.elapsed().as_millis() as u64);
    }
}
