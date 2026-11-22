use super::*;

pub(super) fn query_remote_ci_monitor_observation_with_runner<
    F: FnMut() -> Result<RemoteCiCommandResult, String>,
>(
    request: RemoteCiMonitorStartRequest,
    mut run_observer: F,
    retry_delay: Duration,
) -> RemoteCiMonitorObservation {
    application::query_with_runner(
        request,
        &mut NativeObservation {
            run: move |_: &Path| run_observer(),
            retry_delay,
        },
    )
}
