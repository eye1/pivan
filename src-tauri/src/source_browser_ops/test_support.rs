use super::*;

pub(crate) fn execute_storage_fixture(
    request: SourceRequest,
    repositories: &Path,
    worktrees: &Path,
) -> Result<serde_json::Value, String> {
    execute_with_roots(request, repositories, worktrees)
}
