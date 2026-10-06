use base64::Engine;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScreenshotCaptureResult {
    ok: bool,
    output_path: String,
    capture_method: String,
    capture_owner_pid: u32,
    capture_owner_process: String,
    file_size: u64,
    png_signature_ok: bool,
}

pub(crate) fn write_self_screenshot(
    output_path: &str,
    png_data_url: &str,
) -> Result<ScreenshotCaptureResult, String> {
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
    let encoded = png_data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "self screenshot payload must be a PNG data URL".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|err| format!("failed to decode self screenshot PNG data: {err}"))?;
    if !has_png_signature_bytes(&bytes) {
        return Err("self screenshot payload is not a PNG image".to_string());
    }
    use std::io::Write;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let mut completed = tempfile::NamedTempFile::new_in(parent).map_err(|err| err.to_string())?;
    completed.write_all(&bytes).map_err(|err| err.to_string())?;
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
        capture_method: "self-dom".to_string(),
        capture_owner_pid: std::process::id(),
        capture_owner_process: "Pivan".to_string(),
        file_size: bytes.len() as u64,
        png_signature_ok: true,
    })
}

#[cfg(test)]
fn has_png_signature(path: &Path) -> Result<bool, std::io::Error> {
    let bytes = std::fs::read(path)?;
    Ok(has_png_signature_bytes(&bytes))
}

fn has_png_signature_bytes(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'])
}

#[cfg(test)]
mod tests {
    use super::has_png_signature;

    #[test]
    fn writes_self_screenshot_data_url() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("self.png");
        let data_url = "data:image/png;base64,iVBORw0KGgo=";
        let result = super::write_self_screenshot(out.to_str().unwrap(), data_url).unwrap();
        assert_eq!(result.capture_method, "self-dom");
        assert!(has_png_signature(&out).unwrap());
    }

    #[test]
    fn rejected_payload_preserves_files_but_retains_created_parent() {
        let dir = tempfile::tempdir().unwrap();
        let protected = dir.path().join("keep.txt");
        std::fs::write(&protected, "protected").unwrap();
        let out = dir.path().join("new/self.png");
        for (data, error) in [
            ("not a data URL", "must be a PNG data URL"),
            ("data:image/png;base64,!", "failed to decode"),
            ("data:image/png;base64,bm90IHBuZw==", "not a PNG image"),
        ] {
            assert!(super::write_self_screenshot(out.to_str().unwrap(), data)
                .err()
                .unwrap()
                .contains(error));
            assert!(out.parent().unwrap().is_dir());
            assert!(!out.exists());
        }
        std::fs::write(&out, "existing").unwrap();
        assert!(super::write_self_screenshot(out.to_str().unwrap(), "invalid").is_err());
        assert_eq!(std::fs::read_to_string(out).unwrap(), "existing");
        assert_eq!(std::fs::read_to_string(protected).unwrap(), "protected");
        assert!(super::write_self_screenshot(" ", "invalid")
            .err()
            .unwrap()
            .contains("required"));
    }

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
