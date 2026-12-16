use std::path::Path;

pub(super) fn tolerate_vanished_add(
    path: &Path,
    incremental: bool,
    result: notify::Result<()>,
) -> Result<(), String> {
    match result {
        Ok(()) => Ok(()),
        Err(error) if incremental && matches!(error.kind, notify::ErrorKind::PathNotFound) => {
            Ok(())
        }
        Err(error) => Err(format!(
            "Failed to register watch path {}: {error}",
            path.display()
        )),
    }
}
