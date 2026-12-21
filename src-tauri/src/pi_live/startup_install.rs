use super::{
    live_process::NativeInstallation,
    pi_live,
    recovery::LiveRecovery,
    session_launch::{NativeStartup, PreparedSession},
};
use std::process::Child;
use std::sync::{Arc, Mutex};
use tauri::Runtime;

impl<R: Runtime> NativeStartup<'_, R> {
    pub(super) fn install_started(
        &mut self,
        child: Child,
        prepared: &PreparedSession,
    ) -> Result<(), String> {
        let mut recovery = LiveRecovery::new(
            self.workspace_root.to_string_lossy().into_owned(),
            self.numeric_id,
            self.shell_context.clone(),
        );
        let creator_epic_id = if self.fresh_conversation && self.session_file_path.is_none() {
            self.creator_epic_id.take()
        } else {
            None
        };
        recovery.capture_launch_display(self.display_type, creator_epic_id);
        let recovery = Arc::new(Mutex::new(recovery));
        pi_live::install(NativeInstallation {
            read_cwd: self.workspace_root.clone(),
            tool_boundary_guard: prepared.tool_boundary_guard.clone(),
            recovery,
            child,
            app_handle: self.app_handle.clone(),
            state: self.state.clone(),
            numeric_id: self.numeric_id,
            shell_context_path: Some(prepared.shell_context_path.clone()),
            ownership: self.ownership.clone(),
            session_id: self.session_id.to_owned(),
            session_prompt: self.session_prompt.map(str::to_owned),
            pipes: None,
        })
    }
}
