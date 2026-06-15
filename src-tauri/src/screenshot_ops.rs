use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScreenshotCaptureResult {
    ok: bool,
    output_path: String,
    window_id: u32,
    capture_owner_pid: u32,
    capture_owner_process: String,
    command: Vec<String>,
    stdout: String,
    stderr: String,
    file_size: u64,
    png_signature_ok: bool,
}

pub(crate) fn capture_window(
    window_id: u32,
    output_path: &str,
) -> Result<ScreenshotCaptureResult, String> {
    if window_id == 0 {
        return Err("windowId must be a non-zero macOS window id".to_string());
    }
    if output_path.trim().is_empty() {
        return Err("out/outputPath is required".to_string());
    }

    let path = Path::new(output_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            format!(
                "failed to create screenshot output directory {}: {err}",
                parent.display()
            )
        })?;
    }
    let _ = std::fs::remove_file(path);

    let window_arg = format!("-l{window_id}");
    let output = Command::new("screencapture")
        .arg("-x")
        .arg(&window_arg)
        .arg(path)
        .output()
        .map_err(|err| format!("failed to spawn app-owned screencapture: {err}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        return Err(format!(
            "app-owned screencapture failed with status {}. stdout: {} stderr: {}",
            output.status,
            stdout.trim(),
            stderr.trim()
        ));
    }

    let metadata = std::fs::metadata(path).map_err(|err| {
        format!(
            "screenshot output was not written to {}: {err}",
            path.display()
        )
    })?;
    let file_size = metadata.len();
    if file_size == 0 {
        return Err(format!("screenshot output is empty: {}", path.display()));
    }
    let png_signature_ok = has_png_signature(path).map_err(|err| {
        format!(
            "failed to inspect screenshot PNG signature for {}: {err}",
            path.display()
        )
    })?;
    if !png_signature_ok {
        return Err(format!(
            "screenshot output is not a PNG image: {}",
            path.display()
        ));
    }

    Ok(ScreenshotCaptureResult {
        ok: true,
        output_path: path.to_string_lossy().to_string(),
        window_id,
        capture_owner_pid: std::process::id(),
        capture_owner_process: "RepoHub GUI".to_string(),
        command: vec![
            "screencapture".to_string(),
            "-x".to_string(),
            window_arg,
            path.to_string_lossy().to_string(),
        ],
        stdout,
        stderr,
        file_size,
        png_signature_ok,
    })
}

fn has_png_signature(path: &Path) -> Result<bool, std::io::Error> {
    let bytes = std::fs::read(path)?;
    Ok(bytes.starts_with(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n']))
}

#[cfg(test)]
mod tests {
    use super::has_png_signature;

    #[test]
    fn detects_png_signature() {
        let dir = tempfile::tempdir().unwrap();
        let png = dir.path().join("ok.png");
        std::fs::write(&png, [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0]).unwrap();
        assert!(has_png_signature(&png).unwrap());

        let txt = dir.path().join("no.txt");
        std::fs::write(&txt, b"not png").unwrap();
        assert!(!has_png_signature(&txt).unwrap());
    }
}
