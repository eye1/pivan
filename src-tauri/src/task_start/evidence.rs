use pivan_application::task_authority::start::StartEvidence;
use pivan_domain::task_authority::{ChainNode, CoordinatorGrant, ResumeBinding};
use serde_json::{json, Value};
use std::path::Path;

pub(super) struct NativeStart<'a> {
    pub workspace: &'a Path,
    pub directory: &'a Path,
    pub scope_check: Option<&'a crate::task_successor::ScopeCheck<'a>>,
    pub resolve_history: Option<super::ResolveHistory>,
    pub live_side_session: Option<String>,
}

impl<'a> NativeStart<'a> {
    pub(super) fn new(workspace: &'a Path, directory: &'a Path) -> Self {
        Self {
            workspace,
            directory,
            scope_check: None,
            resolve_history: None,
            live_side_session: None,
        }
    }
}

impl StartEvidence for NativeStart<'_> {
    fn canonical_target(&self, target: &str) -> Result<(), String> {
        super::canonical_target(self.workspace, target)
    }
    fn directory_identity(&self, target: &str) -> Result<String, String> {
        crate::task_successor::directory_identity(Path::new(target))
    }
    fn verify_target(&self, target: &str) -> Result<(), String> {
        super::verify_target(self.workspace, target)
    }
    fn resume_binding(&self, target: &str) -> Result<ResumeBinding, String> {
        super::resume_binding(self.workspace, target)
    }
    fn resolve_resume_path(&self, recorded: &str) -> Result<String, String> {
        self.resolve_history
            .ok_or("Resume history resolver unavailable")?(Some(recorded))?
        .ok_or_else(|| "Could not locate the retained worker's session file".into())
    }
    fn approve_chain(&self, snapshot: &[ChainNode]) -> Result<(), String> {
        crate::task_successor::approve_chain_scoped(self.workspace, snapshot, self.scope_check)
            .map(|_| ())
    }
    fn revoke(&self, target: &str, snapshot: &[ChainNode]) -> Result<(), String> {
        crate::task_successor::revoke_scoped(
            self.workspace,
            target,
            self.scope_check.map(|check| (snapshot, check)),
        )
        .map(|_| ())
    }
    fn task_metadata(&self, target: &str) -> Result<Value, String> {
        super::read(&Path::new(target).join("kanban.json"))
    }
    fn verify_ready(&self, target: &str) -> Result<(), String> {
        crate::app_operations::call(
            self.workspace,
            crate::app_operations::Operation::VerifyTaskReady(Path::new(target)),
        )
        .map(|_| ())
    }
    fn verify_done_target(&self, target: &str) -> Result<(), String> {
        super::verify_done_target(self.workspace, target)
    }
    fn confirm_side_session(&self, _target: &str, rpc: &str) -> Result<(), String> {
        if self.live_side_session.as_deref() == Some(rpc) {
            Ok(())
        } else {
            Err("No confirmed side session; retained attempt remains uncertain".into())
        }
    }
    fn persist_launch(
        &self,
        id: &str,
        target: &str,
        rpc: &str,
        session: &str,
        coordinator: Option<&CoordinatorGrant>,
    ) -> Result<(), String> {
        let mut outcome = json!({"status":"launching","taskPath":target,"rpcSessionId":rpc,"sessionPath":session});
        if let Some(coordinator) = coordinator {
            outcome
                .as_object_mut()
                .ok_or("Invalid launch outcome")?
                .insert("coordinator".into(), json!(coordinator));
        }
        super::write(&self.directory.join(format!("outcome-{id}.json")), &outcome)
    }
}
