use super::{file_at, Scope};
use sha2::{Digest, Sha256};
use std::{ffi::CString, fs::File};

pub(super) fn newest_present(
    current: &Scope,
    directory: &File,
) -> Result<Option<String>, &'static str> {
    for version in (1..current.version).rev() {
        let mut scope = current.clone();
        scope.version = version;
        let base = Sha256::digest(serde_json::to_vec(&scope).map_err(|_e| "cache-write-error")?)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        let mut present = false;
        for slot in 0..2 {
            let name =
                CString::new(format!("{base}.{slot}.cache")).map_err(|_e| "cache-write-error")?;
            match file_at(directory, &name, libc::O_RDONLY) {
                Ok(_) => present = true,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => return Err("cache-write-error"),
            }
        }
        if present {
            return Ok(Some(base));
        }
    }
    Ok(None)
}
