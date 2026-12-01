use base64::Engine;
use serde::Serialize;
use std::path::Path;

mod native;
pub(crate) use native::{capture_native, SnapshotRequest};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScreenshotCaptureResult {
    ok: bool,
    output_path: String,
    capture_method: &'static str,
    capture_owner_pid: u32,
    capture_owner_process: String,
    file_size: u64,
    png_signature_ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<usize>,
}

#[derive(Clone, Copy)]
enum CaptureKind {
    SelfDom,
    #[cfg(any(target_os = "macos", test))]
    NativeWebKit {
        width: usize,
        height: usize,
    },
}

fn prepare_path(output_path: &str) -> Result<&Path, String> {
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
    Ok(path)
}

pub(crate) fn write_self_screenshot(
    output_path: &str,
    png_data_url: &str,
) -> Result<ScreenshotCaptureResult, String> {
    let path = prepare_path(output_path)?;
    let encoded = png_data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "self screenshot payload must be a PNG data URL".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|err| format!("failed to decode self screenshot PNG data: {err}"))?;
    publish_png(path, &bytes, CaptureKind::SelfDom)
}

fn publish_png(
    path: &Path,
    bytes: &[u8],
    kind: CaptureKind,
) -> Result<ScreenshotCaptureResult, String> {
    let (capture_method, width, height) = match kind {
        CaptureKind::SelfDom => ("self-dom", None, None),
        #[cfg(any(target_os = "macos", test))]
        CaptureKind::NativeWebKit { width, height } => ("native-webkit", Some(width), Some(height)),
    };
    if !has_png_signature_bytes(bytes) {
        return Err("self screenshot payload is not a PNG image".to_string());
    }
    use std::io::Write;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let mut completed = tempfile::NamedTempFile::new_in(parent).map_err(|err| err.to_string())?;
    completed.write_all(bytes).map_err(|err| err.to_string())?;
    completed
        .as_file()
        .sync_all()
        .map_err(|err| err.to_string())?;
    completed.persist(path).map_err(|err| {
        format!(
            "failed to publish self screenshot {}: {err}",
            path.display()
        )
    })?;
    Ok(ScreenshotCaptureResult {
        ok: true,
        output_path: path.to_string_lossy().to_string(),
        capture_method,
        capture_owner_pid: std::process::id(),
        capture_owner_process: "Pivan".to_string(),
        file_size: bytes.len() as u64,
        png_signature_ok: true,
        width,
        height,
    })
}

fn has_png_signature_bytes(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'])
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::has_png_signature;
