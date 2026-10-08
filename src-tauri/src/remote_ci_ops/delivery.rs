use super::{RemoteCiMonitorObservation, RemoteCiMonitorSnapshot};
use pivan_application::remote_ci::{publish_observation, ObservationDelivery};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub(crate) fn deliver_observation<R: Runtime>(
    app: &AppHandle<R>,
    cancelled: &AtomicBool,
    observation: RemoteCiMonitorObservation,
) {
    publish_observation(observation, &mut NativeDelivery { app, cancelled });
}
struct NativeDelivery<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    cancelled: &'a AtomicBool,
}
impl<R: Runtime> ObservationDelivery for NativeDelivery<'_, R> {
    fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn emit(&mut self, snapshot: RemoteCiMonitorSnapshot) {
        if snapshot.changed_tasks > 0 || snapshot.resolved > 0 {
            crate::task_retention_ops::wake(
                &self.app.state(),
                std::path::Path::new(&snapshot.workspace_root),
            );
        }
        let _ = self.app.emit("remote-ci-monitor:snapshot", snapshot);
    }
    fn suppressed(&mut self, error: &str) {
        eprintln!("Remote CI observation skipped after transient kanban.json contention: {error}");
    }
}
