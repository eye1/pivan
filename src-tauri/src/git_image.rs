//! Read-only raster transport for Git comparisons. Never serves arbitrary file URLs.
use std::fs::{self, File};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::process::Command;
use std::process::Stdio;

use base64::Engine;
use image::{ImageFormat, ImageReader};
use pivan_application::git_inspection::{self, GitImageRead, GitPaths, ImageBytes};
use pivan_domain::git_inspection::fallback;
use pivan_domain::git_inspection::GitImagePreview;

use crate::app_paths::pivan_worktrees_root;
use crate::git_ops::inspection::NativeDiff;
use crate::workspace_ops::current_workspace_root;

const MAX_BYTES: u64 = 8 * 1024 * 1024;
const MAX_DIMENSION: u32 = 8192;
const MAX_PIXELS: u64 = 16_000_000;

pub(crate) fn read_git_image(path: String) -> Result<GitImagePreview, String> {
    let workspace = current_workspace_root()?;
    read_from_roots(&workspace, pivan_worktrees_root().as_deref(), &path)
}

fn read_from_roots(
    workspace: &Path,
    worktrees: Option<&Path>,
    path: &str,
) -> Result<GitImagePreview, String> {
    git_inspection::read_image(
        &NativeImage(NativeDiff {
            workspace,
            worktrees,
        }),
        path,
    )
}

struct NativeImage<'a>(NativeDiff<'a>);

impl GitPaths for NativeImage<'_> {
    fn admit(&self, requested: &str) -> Result<PathBuf, String> {
        self.0.admit(requested)
    }
    fn root(&self, path: &Path) -> Result<Option<PathBuf>, String> {
        self.0.root(path)
    }
}

impl GitImageRead for NativeImage<'_> {
    fn working_image(&self, file: &Path) -> Result<Option<ImageBytes>, String> {
        // A dangling symlink is present, not a deleted file. Do not substitute HEAD.
        let result = match fs::symlink_metadata(file) {
            Ok(metadata) => {
                if !metadata.is_file() {
                    return Ok(Some(ImageBytes::Fallback(fallback(
                        "unreadable",
                        "Image source is not a regular file.",
                    ))));
                }
                if metadata.len() > MAX_BYTES {
                    return Ok(Some(ImageBytes::Fallback(fallback(
                        "too-large",
                        "Image exceeds the 8 MiB preview limit.",
                    ))));
                }
                let bytes = match File::open(file).and_then(|file| bounded_read(file, MAX_BYTES)) {
                    Ok(bytes) => bytes,
                    Err(error) => {
                        return Ok(Some(ImageBytes::Fallback(fallback(
                            "unreadable",
                            format!("Cannot read working-tree image: {error}"),
                        ))))
                    }
                };
                ImageBytes::Bytes(bytes)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => ImageBytes::Fallback(fallback(
                "unreadable",
                format!("Cannot inspect working-tree image: {error}"),
            )),
        };
        Ok(Some(result))
    }

    fn head_image(&self, file: &Path, repo: &Path) -> Result<ImageBytes, String> {
        let relative = file.strip_prefix(repo).map_err(|error| error.to_string())?;
        let spec = format!("HEAD:{}", relative.to_string_lossy());
        // Resolve immutable blob identity and size before reading stdout. Never accumulate an unbounded git show.
        let object = crate::managed_git_tools::command("git")
            .arg("-C")
            .arg(repo)
            .args(["rev-parse", "--verify", &spec])
            .output()
            .map_err(|error| error.to_string())?;
        if !object.status.success() {
            return Ok(ImageBytes::Fallback(fallback(
                "missing",
                "Image is missing from the working tree and HEAD.",
            )));
        }
        let oid = String::from_utf8_lossy(&object.stdout).trim().to_string();
        let size = crate::managed_git_tools::command("git")
            .arg("-C")
            .arg(repo)
            .args(["cat-file", "-s", &oid])
            .output()
            .map_err(|error| error.to_string())?;
        let size = String::from_utf8_lossy(&size.stdout)
            .trim()
            .parse::<u64>()
            .map_err(|_| "Cannot determine HEAD image size")?;
        if size > MAX_BYTES {
            return Ok(ImageBytes::Fallback(fallback(
                "too-large",
                "HEAD image exceeds the 8 MiB preview limit.",
            )));
        }
        let mut child = crate::managed_git_tools::command("git")
            .arg("-C")
            .arg(repo)
            .args(["cat-file", "blob", &oid])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;
        let bytes = bounded_read(child.stdout.take().ok_or("Missing Git stdout")?, MAX_BYTES);
        if bytes
            .as_ref()
            .map_or(true, |bytes| bytes.len() as u64 > MAX_BYTES)
        {
            let _ = child.kill();
        }
        let status = child.wait().map_err(|error| error.to_string())?;
        if !status.success() {
            return Ok(ImageBytes::Fallback(fallback(
                "unreadable",
                "Cannot read HEAD image blob.",
            )));
        }
        Ok(ImageBytes::Bytes(bytes.map_err(|error| error.to_string())?))
    }

    fn render(&self, bytes: &[u8], source: &'static str) -> GitImagePreview {
        validate_image(bytes, source)
    }
}

fn bounded_read(reader: impl Read, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take(limit + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn validate_image(bytes: &[u8], source: &'static str) -> GitImagePreview {
    if bytes.len() as u64 > MAX_BYTES {
        return fallback("too-large", "Image exceeds the 8 MiB preview limit.");
    }
    let format = match image::guess_format(bytes) {
        Ok(
            format @ (ImageFormat::Png
            | ImageFormat::Jpeg
            | ImageFormat::Gif
            | ImageFormat::WebP
            | ImageFormat::Bmp),
        ) => format,
        _ => {
            return fallback(
                "invalid",
                "Image preview unavailable: invalid or unsupported raster content.",
            )
        }
    };
    let dimensions = ImageReader::with_format(Cursor::new(bytes), format).into_dimensions();
    let (width, height) = match dimensions {
        Ok(dimensions) => dimensions,
        Err(_) => {
            return fallback(
                "invalid",
                "Image preview unavailable: corrupt image header.",
            )
        }
    };
    if width == 0
        || height == 0
        || width > MAX_DIMENSION
        || height > MAX_DIMENSION
        || u64::from(width) * u64::from(height) > MAX_PIXELS
    {
        return fallback(
            "too-large",
            "Image exceeds preview dimensions (8192 per side / 16 million pixels).",
        );
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    if reader.decode().is_err() {
        return fallback(
            "invalid",
            "Image preview unavailable: corrupt or undecodable image.",
        );
    }
    GitImagePreview::Image {
        source,
        mime: format.to_mime_type(),
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(format: ImageFormat) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(3, 2)
            .write_to(&mut output, format)
            .unwrap();
        output.into_inner()
    }

    fn git(repo: &Path, args: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(repo)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn assert_image(
        preview: GitImagePreview,
        bytes: &[u8],
        format: ImageFormat,
        expected_source: &str,
    ) {
        match preview {
            GitImagePreview::Image { source, mime, data } => {
                assert_eq!(source, expected_source);
                assert_eq!(mime, format.to_mime_type());
                assert_eq!(
                    base64::engine::general_purpose::STANDARD
                        .decode(data)
                        .unwrap(),
                    bytes
                );
            }
            other => panic!("Expected image: {other:?}"),
        }
    }

    #[test]
    fn raster_formats_saved_and_deleted_head_preserve_exact_bytes() {
        let root = tempfile::tempdir().unwrap();
        git(root.path(), &["init"]);
        for (format, extension) in [
            (ImageFormat::Png, "PNG"),
            (ImageFormat::Jpeg, "jpeg"),
            (ImageFormat::Gif, "gif"),
            (ImageFormat::WebP, "webp"),
            (ImageFormat::Bmp, "bmp"),
        ] {
            let path = root
                .path()
                .join(format!("image space ' punctuation.{extension}"));
            let bytes = fixture(format);
            fs::write(&path, &bytes).unwrap();
            let load = || read_from_roots(root.path(), None, path.to_str().unwrap()).unwrap();
            assert_image(load(), &bytes, format, "working-tree");
            git(root.path(), &["add", "."]);
            git(
                root.path(),
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.com",
                    "commit",
                    "-m",
                    "image",
                ],
            );
            fs::write(&path, b"<svg>not a raster</svg>").unwrap();
            assert!(matches!(
                load(),
                GitImagePreview::Fallback {
                    reason: "invalid",
                    ..
                }
            ));
            fs::remove_file(&path).unwrap();
            let head = fs::read(root.path().join(".git/HEAD")).unwrap();
            let index = fs::read(root.path().join(".git/index")).unwrap();
            assert_image(load(), &bytes, format, "head");
            assert_eq!(fs::read(root.path().join(".git/HEAD")).unwrap(), head);
            assert_eq!(fs::read(root.path().join(".git/index")).unwrap(), index);
            assert!(!path.exists());
        }
    }

    #[test]
    fn missing_unborn_corrupt_and_limits_are_explicit() {
        let root = tempfile::tempdir().unwrap();
        git(root.path(), &["init"]);
        let path = root.path().join("absent.png");
        assert!(matches!(
            read_from_roots(root.path(), None, path.to_str().unwrap()).unwrap(),
            GitImagePreview::Fallback {
                reason: "missing",
                ..
            }
        ));
        for bytes in [
            Vec::new(),
            b"<svg/>".to_vec(),
            fixture(ImageFormat::Png)[..24].to_vec(),
        ] {
            assert!(matches!(
                validate_image(&bytes, "working-tree"),
                GitImagePreview::Fallback {
                    reason: "invalid",
                    ..
                }
            ));
        }
        let file = File::create(&path).unwrap();
        file.set_len(MAX_BYTES + 1).unwrap();
        assert!(matches!(
            read_from_roots(root.path(), None, path.to_str().unwrap()).unwrap(),
            GitImagePreview::Fallback {
                reason: "too-large",
                ..
            }
        ));
        let mut huge = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(MAX_DIMENSION + 1, 1)
            .write_to(&mut huge, ImageFormat::Png)
            .unwrap();
        assert!(matches!(
            validate_image(huge.get_ref(), "working-tree"),
            GitImagePreview::Fallback {
                reason: "too-large",
                ..
            }
        ));
        assert_eq!(
            bounded_read(Cursor::new(vec![0; 100]), 10).unwrap().len(),
            11
        );
    }

    #[test]
    fn authorized_worktree_and_outside_traversal() {
        let workspace = tempfile::tempdir().unwrap();
        let worktrees = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        git(worktrees.path(), &["init"]);
        let path = worktrees.path().join("image.png");
        let bytes = fixture(ImageFormat::Png);
        fs::write(&path, &bytes).unwrap();
        assert_image(
            read_from_roots(
                workspace.path(),
                Some(worktrees.path()),
                path.to_str().unwrap(),
            )
            .unwrap(),
            &bytes,
            ImageFormat::Png,
            "working-tree",
        );
        assert!(read_from_roots(workspace.path(), None, path.to_str().unwrap()).is_err());
        assert!(read_from_roots(workspace.path(), None, "../absent.png").is_err());
        #[cfg(unix)]
        {
            let target = outside.path().join("outside.png");
            fs::write(&target, &bytes).unwrap();
            let link = worktrees.path().join("link.png");
            std::os::unix::fs::symlink(&target, &link).unwrap();
            assert!(read_from_roots(
                workspace.path(),
                Some(worktrees.path()),
                link.to_str().unwrap()
            )
            .is_err());
            fs::remove_file(target).unwrap();
            assert!(matches!(
                read_from_roots(
                    workspace.path(),
                    Some(worktrees.path()),
                    link.to_str().unwrap()
                )
                .unwrap(),
                GitImagePreview::Fallback {
                    reason: "unreadable",
                    ..
                }
            ));
        }
    }
}
