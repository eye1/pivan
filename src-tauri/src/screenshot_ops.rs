use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CaptureRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl CaptureRect {
    pub(crate) fn new(x: i32, y: i32, width: u32, height: u32) -> Option<Self> {
        if width == 0 || height == 0 {
            return None;
        }
        Some(Self {
            x,
            y,
            width,
            height,
        })
    }

    fn screencapture_arg(&self) -> String {
        format!("-R{},{},{},{}", self.x, self.y, self.width, self.height)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScreenshotCaptureResult {
    ok: bool,
    output_path: String,
    window_id: u32,
    fallback_rect: Option<CaptureRect>,
    capture_method: String,
    capture_owner_pid: u32,
    capture_owner_process: String,
    command: Vec<String>,
    attempted_commands: Vec<Vec<String>>,
    stdout: String,
    stderr: String,
    file_size: u64,
    png_signature_ok: bool,
}

struct CaptureAttempt {
    method: &'static str,
    stdout: String,
    stderr: String,
}

pub(crate) fn capture_window(
    window_id: u32,
    output_path: &str,
    fallback_rect: Option<CaptureRect>,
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

    let window_arg = format!("-l{window_id}");
    let mut attempted_commands = Vec::new();
    let window_capture = run_screencapture(path, &window_arg);
    attempted_commands.push(command_for(path, &window_arg));
    match validate_capture(path, window_capture, "window-id") {
        Ok(attempt) => Ok(success_result(
            path,
            window_id,
            fallback_rect,
            attempt,
            attempted_commands,
        )),
        Err(window_error) => {
            if let Some(rect) = fallback_rect.clone() {
                let rect_arg = rect.screencapture_arg();
                let rect_capture = run_screencapture(path, &rect_arg);
                attempted_commands.push(command_for(path, &rect_arg));
                match validate_capture(path, rect_capture, "rect-fallback") {
                    Ok(attempt) => Ok(success_result(
                        path,
                        window_id,
                        Some(rect),
                        attempt,
                        attempted_commands,
                    )),
                    Err(rect_error) => Err(format!(
                        "app-owned screencapture failed for window-id and rect fallback. window-id error: {window_error}; rect fallback error: {rect_error}"
                    )),
                }
            } else {
                Err(format!(
                    "app-owned screencapture failed for window-id and no fallback rect was provided. {window_error}"
                ))
            }
        }
    }
}

fn run_screencapture(path: &Path, target_arg: &str) -> Result<std::process::Output, String> {
    let _ = std::fs::remove_file(path);
    Command::new("screencapture")
        .arg("-x")
        .arg(target_arg)
        .arg(path)
        .output()
        .map_err(|err| format!("failed to spawn app-owned screencapture: {err}"))
}

fn validate_capture(
    path: &Path,
    output: Result<std::process::Output, String>,
    method: &'static str,
) -> Result<CaptureAttempt, String> {
    let output = output?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        return Err(format!(
            "{method} status {}. stdout: {} stderr: {}",
            output.status,
            stdout.trim(),
            stderr.trim()
        ));
    }

    let metadata = std::fs::metadata(path).map_err(|err| {
        format!(
            "{method} output was not written to {}: {err}",
            path.display()
        )
    })?;
    let file_size = metadata.len();
    if file_size == 0 {
        return Err(format!("{method} output is empty: {}", path.display()));
    }
    let png_signature_ok = has_png_signature(path).map_err(|err| {
        format!(
            "failed to inspect {method} PNG signature for {}: {err}",
            path.display()
        )
    })?;
    if !png_signature_ok {
        return Err(format!(
            "{method} output is not a PNG image: {}",
            path.display()
        ));
    }

    Ok(CaptureAttempt {
        method,
        stdout,
        stderr,
    })
}

fn success_result(
    path: &Path,
    window_id: u32,
    fallback_rect: Option<CaptureRect>,
    attempt: CaptureAttempt,
    attempted_commands: Vec<Vec<String>>,
) -> ScreenshotCaptureResult {
    let command = attempted_commands
        .last()
        .cloned()
        .unwrap_or_else(|| vec!["screencapture".to_string()]);
    ScreenshotCaptureResult {
        ok: true,
        output_path: path.to_string_lossy().to_string(),
        window_id,
        fallback_rect,
        capture_method: attempt.method.to_string(),
        capture_owner_pid: std::process::id(),
        capture_owner_process: "RepoHub GUI".to_string(),
        command,
        attempted_commands,
        stdout: attempt.stdout,
        stderr: attempt.stderr,
        file_size: std::fs::metadata(path)
            .map(|metadata| metadata.len())
            .unwrap_or(0),
        png_signature_ok: true,
    }
}

fn command_for(path: &Path, target_arg: &str) -> Vec<String> {
    vec![
        "screencapture".to_string(),
        "-x".to_string(),
        target_arg.to_string(),
        path.to_string_lossy().to_string(),
    ]
}

fn has_png_signature(path: &Path) -> Result<bool, std::io::Error> {
    let bytes = std::fs::read(path)?;
    Ok(bytes.starts_with(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n']))
}

#[cfg(test)]
mod tests {
    use super::{has_png_signature, CaptureRect};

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

    #[test]
    fn capture_rect_requires_positive_size_and_formats_screencapture_arg() {
        assert!(CaptureRect::new(0, 0, 0, 100).is_none());
        assert!(CaptureRect::new(0, 0, 100, 0).is_none());
        let rect = CaptureRect::new(12, -34, 640, 480).unwrap();
        assert_eq!(rect.screencapture_arg(), "-R12,-34,640,480");
    }
}
