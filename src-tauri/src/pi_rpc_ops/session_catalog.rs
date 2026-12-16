use std::fs;
use std::io::Write;
use std::path::Path;

pub(super) fn materialize_pivan_session_catalog(path: &Path) -> Result<(), String> {
    let source = include_str!("../../../src/piExtensions/pivanSessionCatalog.ts");
    if fs::read_to_string(path).ok().as_deref() == Some(source) {
        return Ok(());
    }
    let temporary = path.with_extension(format!(
        "{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos()
    ));
    let mut created = false;
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        created = true;
        file.write_all(source.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temporary, path)
    })();
    if created && result.is_err() {
        if let Err(error) = fs::remove_file(&temporary) {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!(
                    "[pi-rpc] Could not remove temporary session catalog: {:?}",
                    error.kind()
                );
            }
        }
    }
    result.map_err(|error| format!("Failed to materialize Pi session catalog extension: {error}"))
}
