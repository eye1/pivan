use super::*;

pub(crate) fn query_harness_ci_status(workspace_root: String) -> HarnessCiStatus {
    application::query_harness_ci_status(workspace_root, &mut NativeMonitor { cancelled: None })
}
