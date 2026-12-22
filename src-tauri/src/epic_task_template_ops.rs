use pivan_domain::workspace::task_templates::EpicTaskTemplateCatalog;
use pivan_domain::workspace::task_templates::{
    parse_template, valid_template_stem, EpicTaskTemplate, TemplateDiagnostic, MAX_TEMPLATE_BYTES,
    MAX_TEMPLATE_ENTRIES,
};
use std::fs::{self, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy)]
pub(crate) enum EpicTemplateKind {
    Task,
    Assistant,
}

impl EpicTemplateKind {
    fn folder(&self) -> &'static str {
        match self {
            Self::Task => "task-templates",
            Self::Assistant => "assistant-templates",
        }
    }

    fn id_prefix(&self) -> &'static str {
        match self {
            Self::Task => "epic",
            Self::Assistant => "assistant",
        }
    }
}

fn directory(path: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !metadata.file_type().is_dir() {
        return Err(format!(
            "{} must be a real directory, not a symlink",
            path.display()
        ));
    }
    Ok(())
}

fn entries(path: &Path, limit: usize) -> Result<Vec<PathBuf>, String> {
    let entries = fs::read_dir(path).map_err(|e| format!("Cannot list {}: {e}", path.display()))?;
    let mut paths = Vec::new();
    for entry in entries.take(limit + 1) {
        paths.push(
            entry
                .map_err(|e| format!("Cannot list {}: {e}", path.display()))?
                .path(),
        );
    }
    if paths.len() > limit {
        return Err(format!(
            "{} exceeds {limit} directory entries; remove excess entries",
            path.display()
        ));
    }
    paths.sort();
    Ok(paths)
}

fn read_template(path: &Path, folder: &Path) -> Result<String, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.file_type().is_file() {
        return Err(
            "Expected a regular Markdown file; symlinks and directories are not allowed".into(),
        );
    }
    let canonical = path.canonicalize().map_err(|e| e.to_string())?;
    if canonical.parent() != Some(folder) {
        return Err("Template escapes its canonical epic template folder".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options
        .open(&canonical)
        .map_err(|e| format!("Cannot read template: {e}"))?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_TEMPLATE_BYTES {
        return Err("Expected a regular file of at most 64 KiB".into());
    }
    let mut content = String::new();
    file.take(MAX_TEMPLATE_BYTES + 1)
        .read_to_string(&mut content)
        .map_err(|e| format!("Cannot read UTF-8 template: {e}"))?;
    Ok(content)
}

fn discover(
    root: &Path,
    workspace_root: &str,
    epic_id: &str,
    kind: EpicTemplateKind,
) -> Result<EpicTaskTemplateCatalog, String> {
    if epic_id.len() < 5
        || !epic_id
            .strip_prefix('E')
            .is_some_and(|digits| digits.bytes().all(|c| c.is_ascii_digit()))
    {
        return Err("Choose a valid existing epic ID".into());
    }
    let epics = root.join("epics");
    directory(&epics)?;
    let prefix = format!("{epic_id}-");
    let matches: Vec<_> = entries(&epics, 4096)?
        .into_iter()
        .filter(|path| {
            path.file_name()
                .and_then(|v| v.to_str())
                .is_some_and(|v| v.starts_with(&prefix))
        })
        .collect();
    let [epic] = matches.as_slice() else {
        return Err(format!(
            "Epic {epic_id} is missing or ambiguous in the selected workspace"
        ));
    };
    directory(epic)?;
    let marker = fs::symlink_metadata(epic.join("epic.md"))
        .map_err(|e| format!("Epic marker unavailable: {e}"))?;
    if !marker.file_type().is_file() {
        return Err("Epic marker must be a regular epic.md file".into());
    }
    let folder_name = kind.folder();
    let folder = epic.join(folder_name);
    match fs::symlink_metadata(&folder) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(EpicTaskTemplateCatalog::default())
        }
        Err(e) => return Err(format!("Cannot inspect {folder_name}: {e}")),
        Ok(_) => directory(&folder)?,
    }
    if folder.canonicalize().map_err(|e| e.to_string())? != folder {
        return Err("Template folder must remain inside the canonical selected epic".into());
    }
    let mut catalog = EpicTaskTemplateCatalog::default();
    for path in entries(&folder, MAX_TEMPLATE_ENTRIES)? {
        if path.extension().and_then(|v| v.to_str()) != Some("md") {
            continue;
        }
        let relative_path = path
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .into_owned();
        let result = (|| {
            let stem = path
                .file_stem()
                .and_then(|v| v.to_str())
                .ok_or("Filename must be UTF-8")?;
            if !valid_template_stem(stem) {
                return Err(
                    "Use a 1–80 character ASCII letter/digit/hyphen/underscore filename stem"
                        .into(),
                );
            }
            let (name, description, guidance) = parse_template(&read_template(&path, &folder)?)?;
            Ok(EpicTaskTemplate {
                id: format!("{}:{epic_id}:{stem}", kind.id_prefix()),
                workspace_root: workspace_root.into(),
                epic_id: epic_id.into(),
                name,
                description,
                relative_path: relative_path.clone(),
                guidance,
            })
        })();
        match result {
            Ok(template) => catalog.templates.push(template),
            Err(message) => catalog.diagnostics.push(TemplateDiagnostic {
                relative_path,
                message,
            }),
        }
    }
    Ok(catalog)
}

pub(crate) fn list_epic_templates(
    expected_workspace_root: String,
    epic_id: String,
    kind: EpicTemplateKind,
) -> Result<EpicTaskTemplateCatalog, String> {
    let selected = crate::workspace_ops::current_workspace_root()?;
    if selected.to_string_lossy() != expected_workspace_root {
        return Err("Selected workspace changed; reopen New AI Session".into());
    }
    let root = selected.canonicalize().map_err(|e| e.to_string())?;
    discover(&root, &expected_workspace_root, &epic_id, kind)
}

#[cfg(test)]
mod tests;
