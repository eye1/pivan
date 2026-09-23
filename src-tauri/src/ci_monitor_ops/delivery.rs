use super::CiMonitorSnapshot;
use pivan_application::ci_monitor::{publish_snapshot, SnapshotDelivery};
use pivan_domain::local_ci_history::{LocalCiHistoryErrorRequest, LocalCiHistoryObservation};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub(crate) fn deliver_snapshot<R: Runtime>(
    app: &AppHandle<R>,
    cancelled: &AtomicBool,
    workspace: &str,
    snapshot: CiMonitorSnapshot,
) {
    publish_snapshot(workspace, snapshot, &mut NativeDelivery { app, cancelled });
}
struct NativeDelivery<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    cancelled: &'a AtomicBool,
}
impl<R: Runtime> SnapshotDelivery for NativeDelivery<'_, R> {
    fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn record(&mut self, observation: &LocalCiHistoryObservation) {
        let history = self
            .app
            .state::<crate::local_ci_history::LocalCiHistoryState>();
        let _ = history.record_observation(observation);
    }
    fn emit(&mut self, snapshot: CiMonitorSnapshot) -> Result<(), String> {
        self.app
            .emit("ci-monitor:snapshot", snapshot)
            .map_err(|error| error.to_string())
    }
    fn record_error(&mut self, request: LocalCiHistoryErrorRequest) {
        self.app
            .state::<crate::local_ci_history::LocalCiHistoryState>()
            .record_orchestration_error(request);
    }
}
