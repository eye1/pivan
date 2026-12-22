use std::{
    fs::{self, File},
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::Path,
};

pub(crate) fn read(path: &Path, label: &str, default: bool) -> Result<bool, String> {
    let file = match File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && !path.is_symlink() => {
            return Ok(default);
        }
        Err(error) => return Err(format!("Cannot open the {label}: {}", error.kind())),
    };
    if !file.metadata().is_ok_and(|meta| meta.is_file()) {
        return Err(format!("Invalid {label} file"));
    }
    let mut bytes = Vec::new();
    file.take(17)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Cannot read the {label}: {}", error.kind()))?;
    if bytes.len() > 16 {
        return Err(format!("Oversized {label} file"));
    }
    serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid {label} file: {:?}", error.classify()))
}

pub(crate) fn save(path: &Path, label: &str, value: bool) -> Result<(), String> {
    read(path, label, false)?;
    let parent = path
        .parent()
        .ok_or_else(|| format!("The {label} directory is unavailable"))?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Cannot create the {label} directory: {}", error.kind()))?;
    crate::atomic_file::replace(path, if value { b"true\n" } else { b"false\n" })
        .map_err(|error| format!("Cannot save the {label}: {}", error.kind()))
}

#[cfg(test)]
mod tests;
