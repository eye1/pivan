use pivan_application::task_authority::successor::SuccessorEvidence;
use pivan_domain::task_authority::successor::{Edge, Ledger, Run};
use serde_json::Value;
use std::path::Path;

pub(super) struct NativeSuccessor<'a> {
    pub workspace: &'a Path,
    pub root: &'a Path,
}
impl SuccessorEvidence for NativeSuccessor<'_> {
    fn declaration_matches(&self, edge: &Edge) -> bool {
        super::chain::declaration_matches(edge)
    }
    fn request_exists(&self, run: &Run) -> bool {
        Path::new(&run.channel).join("request.json").exists()
    }
    fn request_matches(&self, run: &Run) -> bool {
        super::read_binding(&Path::new(&run.channel).join("request.json"))
            .is_ok_and(|binding| binding == run.binding)
    }
    fn records(&self, run: &Run) -> Result<(), String> {
        super::records(run)
    }
    fn verify_unattempted(&self, target: &str) -> Result<(), String> {
        super::verify_unattempted(target)
    }
    fn verify_ready(&self, target: &str) -> Result<(), String> {
        crate::app_operations::call(
            self.workspace,
            crate::app_operations::Operation::VerifyTaskReady(Path::new(target)),
        )
        .map(|_| ())
    }
    fn task_metadata(&self, target: &str) -> Result<Value, String> {
        super::read(&Path::new(target).join("kanban.json"))
    }
    fn task_locked(&self, target: &str) -> bool {
        Path::new(target).join(".lock").exists()
    }
    fn persist_launch(&self, ledger: &Ledger) -> Result<(), String> {
        super::write(&self.root.join("ledger.json"), ledger)
    }
}
