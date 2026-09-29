use pivan_application::task_authority::start::StartEvidence;
use pivan_domain::task_authority::ChainNode;
use serde_json::{json, Value};
use std::path::Path;

pub(super) struct NativeStart<'a> {
    pub workspace: &'a Path,
    pub directory: &'a Path,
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
    fn approve_chain(&self, snapshot: &[ChainNode]) -> Result<(), String> {
        crate::task_successor::approve_chain(self.workspace, snapshot).map(|_| ())
    }
    fn revoke(&self, target: &str) -> Result<(), String> {
        crate::task_successor::revoke(self.workspace, target).map(|_| ())
    }
    fn task_metadata(&self, target: &str) -> Result<Value, String> {
        super::read_metadata(&Path::new(target).join("kanban.json"))
    }
    fn verify_ready(&self, target: &str) -> Result<(), String> {
        crate::app_operations::call(
            self.workspace,
            crate::app_operations::Operation::VerifyTaskReady(Path::new(target)),
        )
        .map(|_| ())
    }
    fn persist_launch(
        &self,
        id: &str,
        target: &str,
        rpc: &str,
        session: &str,
    ) -> Result<(), String> {
        super::write(
            &self.directory.join(format!("outcome-{id}.json")),
            &json!({"status":"launching","taskPath":target,"rpcSessionId":rpc,"sessionPath":session}),
        )
    }
}
