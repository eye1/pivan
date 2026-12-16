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
) -> Option<bool> {
    let mut delivery = NativeDelivery {
        app,
        cancelled,
        emitted: None,
    };
    publish_snapshot(workspace, snapshot, &mut delivery);
    delivery.emitted
}
struct NativeDelivery<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    cancelled: &'a AtomicBool,
    emitted: Option<bool>,
}
impl<R: Runtime> SnapshotDelivery for NativeDelivery<'_, R> {
    fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn record(&mut self, observation: &LocalCiHistoryObservation) {
        let history = self
            .app
            .state::<crate::local_ci_history::LocalCiHistoryState>();
        if history.record_observation(observation).is_err() {
            eprintln!("[local-ci-history] Could not record monitor observation");
        }
    }
    fn emit(&mut self, snapshot: CiMonitorSnapshot) -> Result<(), String> {
        let result = self
            .app
            .emit("ci-monitor:snapshot", snapshot)
            .map_err(|error| error.to_string());
        self.emitted = Some(result.is_ok());
        result
    }
    fn record_error(&mut self, request: LocalCiHistoryErrorRequest) {
        self.app
            .state::<crate::local_ci_history::LocalCiHistoryState>()
            .record_orchestration_error(request);
    }
}
