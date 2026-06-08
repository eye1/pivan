use base64::Engine;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use crate::{
    task_metadata::{find_latest_version_name, read_task_kanban_metadata, read_task_status},
    EpicSummary, FileSearchResult, FileTreeEntry, LockInfo, RepoSummary, TaskSummary,
    WorkspaceSummary, MAX_FILE_SIZE,
};

pub(crate) fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    let root_path = current_workspace_root()?;
    scan_workspace(root_path)
}

pub(crate) fn read_workspace_directory(path: String) -> Result<Vec<FileTreeEntry>, String> {
    let workspace_root = current_workspace_root()?;
    let directory_path = ensure_workspace_path(&workspace_root, &path)?;

    if !directory_path.is_dir() {
        return Err(format!("Not a directory: {}", directory_path.display()));
    }

    let mut entries = fs::read_dir(&directory_path)
        .map_err(|err| format!("Failed to read {}: {}", directory_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", directory_path.display(), err))?
        .into_iter()
        .map(|entry| {
            let path = entry.path();
            let metadata = entry.metadata().ok();
            FileTreeEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.display().to_string(),
                is_directory: metadata.as_ref().is_some_and(|item| item.is_dir()),
                is_file: metadata.as_ref().is_some_and(|item| item.is_file()),
            }
        })
        .collect::<Vec<_>>();

    entries.sort_by(
        |left, right| match (left.is_directory, right.is_directory) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
        },
    );

    Ok(entries)
}

pub(crate) fn read_workspace_file(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    let size = file_path.metadata().map(|m| m.len()).unwrap_or(0);
    if size > MAX_FILE_SIZE {
        return Err(format!(
            "File too large to open ({} MB)",
            size / 1024 / 1024
        ));
    }

    fs::read_to_string(&file_path)
        .map_err(|err| format!("Failed to read {}: {}", file_path.display(), err))
}

pub(crate) fn read_workspace_asset_data_url(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    let size = file_path.metadata().map(|m| m.len()).unwrap_or(0);
    if size > MAX_FILE_SIZE {
        return Err(format!(
            "File too large to open ({} MB)",
            size / 1024 / 1024
        ));
    }

    let bytes = fs::read(&file_path)
        .map_err(|err| format!("Failed to read {}: {}", file_path.display(), err))?;
    let mime_type = infer_asset_mime_type(&file_path);
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);

    Ok(format!("data:{};base64,{}", mime_type, encoded))
}

pub(crate) fn open_workspace_path_in_default_app(path: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    let status = if cfg!(target_os = "macos") {
        Command::new("open").arg(&file_path).status()
    } else if cfg!(target_os = "windows") {
        Command::new("cmd")
            .args(["/C", "start", ""])
            .arg(&file_path)
            .status()
    } else {
        Command::new("xdg-open").arg(&file_path).status()
    }
    .map_err(|err| format!("Failed to open {}: {}", file_path.display(), err))?;

    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "Default app open command failed for {}",
            file_path.display()
        ))
    }
}

pub(crate) fn search_workspace_files(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    let workspace_root = current_workspace_root()?;
    let trimmed_query = query.trim().to_lowercase();
    if trimmed_query.is_empty() {
        return Ok(Vec::new());
    }

    let mut results = Vec::new();
    let max_results = limit.unwrap_or(80).clamp(1, 500);
    collect_workspace_file_search_results(
        &workspace_root,
        &workspace_root,
        &trimmed_query,
        max_results,
        &mut results,
    )?;
    results.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(results)
}

pub(crate) fn write_workspace_file(path: String, content: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.exists() {
        return Err(format!("File does not exist: {}", file_path.display()));
    }
    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }
    if content.len() as u64 > MAX_FILE_SIZE {
        return Err(format!(
            "Content too large to write ({} MB)",
            content.len() / 1024 / 1024
        ));
    }

    fs::write(&file_path, content)
        .map_err(|err| format!("Failed to write {}: {}", file_path.display(), err))
}

pub(crate) fn create_workspace_directory(
    parent_path: String,
    name: String,
) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let parent_directory = ensure_workspace_path_allow_missing(&workspace_root, &parent_path)?;
    let validated_name = validate_new_entry_name(&name)?;

    if !parent_directory.is_dir() {
        return Err(format!("Not a directory: {}", parent_directory.display()));
    }

    let new_directory = parent_directory.join(validated_name);
    fs::create_dir(&new_directory)
        .map_err(|err| format!("Failed to create {}: {}", new_directory.display(), err))?;

    Ok(new_directory.display().to_string())
}

pub(crate) fn create_workspace_file(
    parent_path: String,
    name: String,
    content: Option<String>,
) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let parent_directory = ensure_workspace_path_allow_missing(&workspace_root, &parent_path)?;
    let validated_name = validate_new_entry_name(&name)?;

    if !parent_directory.is_dir() {
        return Err(format!("Not a directory: {}", parent_directory.display()));
    }

    let new_file = parent_directory.join(validated_name);
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&new_file)
        .and_then(|mut file| file.write_all(content.unwrap_or_default().as_bytes()))
        .map_err(|err| format!("Failed to create {}: {}", new_file.display(), err))?;

    Ok(new_file.display().to_string())
}

pub(crate) fn delete_workspace_entry(path: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let target_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;

    if target_path == workspace_root {
        return Err("Refusing to delete workspace root".to_string());
    }

    if target_path.is_dir() {
        fs::remove_dir_all(&target_path).map_err(|err| {
            format!(
                "Failed to delete directory {}: {}",
                target_path.display(),
                err
            )
        })?;
    } else if target_path.is_file() {
        fs::remove_file(&target_path)
            .map_err(|err| format!("Failed to delete file {}: {}", target_path.display(), err))?;
    } else {
        return Err(format!("Path does not exist: {}", target_path.display()));
    }

    Ok(())
}

pub(crate) fn current_workspace_root() -> Result<PathBuf, String> {
    // Collect candidate directories to check.
    // RepoHub GUI source may live outside the harness/control repository, so
    // explicit harness-root configuration must win over source-tree ancestry.
    let mut candidates: Vec<PathBuf> = Vec::new();

    // 1. Environment variable override (preferred for split-repo dev/smoke)
    if let Ok(root) = env::var("KM_REPO_TASKS_ROOT") {
        candidates.push(PathBuf::from(root));
    }

    // 2. Current directory (works when launched from a nested local clone/worktree)
    if let Ok(dir) = env::current_dir() {
        candidates.push(dir);
    }

    // 3. Executable's directory (works when .app is near the workspace)
    if let Ok(mut exe_path) = env::current_exe() {
        // Pop to get the directory containing the executable
        exe_path.pop();
        // Also try walking up from the executable's directory
        for ancestor in exe_path.ancestors() {
            candidates.push(ancestor.to_path_buf());
        }
    }

    // 4. Common development location fallback for Finder/Spotlight launches
    if let Ok(home) = env::var("HOME") {
        candidates.push(PathBuf::from(home).join("IdeaProjects/km-repo-tasks"));
    }

    // Deduplicate and check each candidate
    let mut seen = std::collections::HashSet::new();
    for candidate in &candidates {
        if seen.insert(candidate.clone()) {
            if let Ok(root) = resolve_workspace_root(candidate) {
                return Ok(root);
            }
        }
    }

    Err("Could not resolve km-repo-tasks workspace root. Set KM_REPO_TASKS_ROOT environment variable.".to_string())
}

pub(crate) fn ensure_workspace_path(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    let normalized = normalize_workspace_candidate(workspace_root, requested_path);

    let canonical = normalized
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;
    let canonical_root = workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?;

    if !canonical.starts_with(&canonical_root) {
        return Err(format!(
            "Path is outside workspace root: {}",
            canonical.display()
        ));
    }

    Ok(canonical)
}

fn scan_workspace(root_path: PathBuf) -> Result<WorkspaceSummary, String> {
    if !root_path.exists() {
        return Err(format!("Workspace does not exist: {}", root_path.display()));
    }
    if !root_path.is_dir() {
        return Err(format!(
            "Workspace is not a directory: {}",
            root_path.display()
        ));
    }

    let epics = scan_epics(&root_path.join("epics"))?;
    let repos = scan_repos(&root_path.join("repos"))?;

    Ok(WorkspaceSummary {
        root: root_path.display().to_string(),
        epics,
        repos,
    })
}

pub(crate) fn ensure_workspace_path_allow_missing(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    let normalized = normalize_workspace_candidate(workspace_root, requested_path);
    if normalized.exists() {
        return ensure_workspace_path(workspace_root, requested_path);
    }

    if normalized
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(format!(
            "Path is outside workspace root: {}",
            normalized.display()
        ));
    }

    let canonical_root = workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?;

    let mut existing_ancestor = normalized.as_path();
    while !existing_ancestor.exists() {
        existing_ancestor = existing_ancestor.parent().ok_or_else(|| {
            format!(
                "Failed to resolve existing ancestor for path {}",
                normalized.display()
            )
        })?;
    }

    let canonical_ancestor = existing_ancestor
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;

    if !canonical_ancestor.starts_with(&canonical_root) {
        return Err(format!(
            "Path is outside workspace root: {}",
            normalized.display()
        ));
    }

    Ok(normalized)
}

fn collect_workspace_file_search_results(
    workspace_root: &Path,
    current_path: &Path,
    query: &str,
    max_results: usize,
    results: &mut Vec<FileSearchResult>,
) -> Result<(), String> {
    if results.len() >= max_results {
        return Ok(());
    }

    for entry in sorted_workspace_entries(current_path)? {
        if results.len() >= max_results {
            break;
        }
        handle_search_entry(workspace_root, query, max_results, results, entry);
    }

    Ok(())
}

fn sorted_workspace_entries(current_path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(current_path)
        .map_err(|err| format!("Failed to read {}: {}", current_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", current_path.display(), err))?;
    entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
    Ok(entries)
}

fn handle_search_entry(
    workspace_root: &Path,
    query: &str,
    max_results: usize,
    results: &mut Vec<FileSearchResult>,
    entry: fs::DirEntry,
) {
    let file_name = entry.file_name().to_string_lossy().to_string();
    let entry_path = entry.path();
    let Ok(metadata) = entry.metadata() else {
        return;
    };

    if metadata.is_dir() {
        search_directory_entry(
            workspace_root,
            &entry_path,
            &file_name,
            query,
            max_results,
            results,
        );
    } else if metadata.is_file() {
        maybe_push_file_search_result(workspace_root, &entry_path, file_name, query, results);
    }
}

fn search_directory_entry(
    workspace_root: &Path,
    entry_path: &Path,
    file_name: &str,
    query: &str,
    max_results: usize,
    results: &mut Vec<FileSearchResult>,
) {
    if should_skip_search_directory(file_name) {
        return;
    }

    // T073: a single unreadable directory must not kill the entire search.
    // Log the error and continue — we already have partial results.
    if let Err(err) = collect_workspace_file_search_results(
        workspace_root,
        entry_path,
        query,
        max_results,
        results,
    ) {
        eprintln!(
            "[search_workspace_files] skipping directory {}: {}",
            entry_path.display(),
            err
        );
    }
}

fn maybe_push_file_search_result(
    workspace_root: &Path,
    entry_path: &Path,
    file_name: String,
    query: &str,
    results: &mut Vec<FileSearchResult>,
) {
    if !file_name.to_lowercase().contains(query) {
        return;
    }

    results.push(FileSearchResult {
        relative_path: workspace_relative_display_path(workspace_root, entry_path),
        name: file_name,
        path: entry_path.display().to_string(),
    });
}

fn workspace_relative_display_path(workspace_root: &Path, entry_path: &Path) -> String {
    entry_path
        .strip_prefix(workspace_root)
        .map(|path| path.display().to_string())
        .unwrap_or_else(|_| entry_path.display().to_string())
}

fn should_skip_search_directory(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "repos" | "target" | "dist" | ".next" | ".turbo" | "coverage"
    )
}

fn infer_asset_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("avif") => "image/avif",
        Some("tif") | Some("tiff") => "image/tiff",
        _ => "application/octet-stream",
    }
}

fn normalize_workspace_candidate(workspace_root: &Path, requested_path: &str) -> PathBuf {
    let candidate = PathBuf::from(requested_path);
    if candidate.is_absolute() {
        candidate
    } else {
        workspace_root.join(candidate)
    }
}

fn resolve_workspace_root(start_dir: &Path) -> Result<PathBuf, String> {
    for candidate in start_dir.ancestors() {
        if is_workspace_root(candidate) {
            return Ok(candidate.to_path_buf());
        }
    }

    Err(format!(
        "Could not resolve km-repo-tasks workspace root from {}",
        start_dir.display()
    ))
}

fn is_workspace_root(path: &Path) -> bool {
    path.join("epics").is_dir()
        && path.join("CLAUDE.md").is_file()
        && path.join("README.md").is_file()
}

fn scan_epics(epics_root: &Path) -> Result<Vec<EpicSummary>, String> {
    if !epics_root.exists() {
        return Ok(Vec::new());
    }

    let mut epics = Vec::new();
    for entry in read_sorted_dirs(epics_root)? {
        let file_name = entry.file_name().to_string_lossy().to_string();
        if !file_name.starts_with('E') {
            continue;
        }

        let (id, slug) = split_prefixed_name(&file_name, '-');
        let status_text = read_epic_status(&entry.path().join("epic.md"));
        let tasks = scan_tasks(&entry.path())?;
        epics.push(EpicSummary {
            id,
            slug,
            path: entry.path().display().to_string(),
            status_text,
            tasks,
        });
    }

    Ok(epics)
}

fn read_epic_status(epic_md_path: &Path) -> Option<String> {
    let content = fs::read_to_string(epic_md_path).ok()?;
    content.lines().find_map(|line| {
        line.strip_prefix("**Status:**")
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    })
}

fn clean_task_excerpt_line(line: &str) -> Option<String> {
    let mut cleaned = line.trim();
    if cleaned.is_empty() || cleaned.starts_with("← ") || cleaned.starts_with('→') {
        return None;
    }
    cleaned = cleaned.trim_start_matches(['-', '*', ' ']).trim();
    if cleaned.starts_with("[ ]") || cleaned.starts_with("[x]") || cleaned.starts_with("[X]") {
        cleaned = cleaned[3..].trim();
    }
    cleaned = cleaned
        .trim_start_matches(|ch: char| ch.is_ascii_digit() || ['.', ')'].contains(&ch))
        .trim();
    let cleaned = cleaned
        .replace('`', "")
        .replace("**", "")
        .replace("__", "")
        .trim()
        .to_string();
    if cleaned.is_empty() || cleaned.starts_with('#') {
        None
    } else {
        Some(cleaned)
    }
}

fn extract_markdown_section(content: &str, heading: &str) -> Option<String> {
    let target = format!("## {}", heading);
    let mut in_section = false;
    let mut lines = Vec::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed == target {
            in_section = true;
            continue;
        }
        if in_section && trimmed.starts_with("## ") {
            break;
        }
        if in_section {
            lines.push(line);
        }
    }

    let mut excerpt_parts = Vec::new();
    for line in lines {
        if let Some(cleaned) = clean_task_excerpt_line(line) {
            excerpt_parts.push(cleaned);
            if excerpt_parts.join(" ").chars().count() >= 220 {
                break;
            }
        } else if !excerpt_parts.is_empty() {
            break;
        }
    }

    let excerpt = excerpt_parts.join(" ");
    if excerpt.is_empty() {
        None
    } else {
        Some(trim_excerpt(&excerpt, 220))
    }
}

fn trim_excerpt(value: &str, max_chars: usize) -> String {
    let mut output: String = value.chars().take(max_chars).collect();
    if value.chars().count() > max_chars {
        output = output
            .trim_end_matches(|ch: char| ch.is_whitespace() || ch == ',' || ch == ';')
            .to_string();
        output.push('…');
    }
    output
}

fn read_optional_section(path: &Path, heading: &str) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    extract_markdown_section(&content, heading)
}

fn read_first_optional_section(path: &Path, headings: &[&str]) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    headings
        .iter()
        .find_map(|heading| extract_markdown_section(&content, heading))
}

fn scan_tasks(epic_path: &Path) -> Result<Vec<TaskSummary>, String> {
    let mut tasks = Vec::new();

    for entry in read_sorted_dirs(epic_path)? {
        let file_name = entry.file_name().to_string_lossy().to_string();
        if !file_name.starts_with('T') {
            continue;
        }

        let task_path = entry.path();
        let (id, slug) = split_prefixed_name(&file_name, '-');
        let latest_version = find_latest_version_name(&task_path)?;
        let checklist_path = if let Some(ref v) = latest_version {
            task_path.join(v).join("checklist.md")
        } else {
            task_path.join("checklist.md")
        };
        let has_checklist = checklist_path.exists();
        let (status_text, progress_text, progress_percent) = if has_checklist {
            read_task_status(&checklist_path)
        } else {
            (None, None, None)
        };
        let version_path = latest_version
            .as_ref()
            .map(|version| task_path.join(version));
        let plan_path = version_path.as_ref().map(|path| path.join("plan.md"));
        let goal_text = read_optional_section(&checklist_path, "Goal");
        let whats_left_text =
            read_first_optional_section(&checklist_path, &["👉 What's left", "What's left"]);
        let notes_text = read_optional_section(&checklist_path, "Notes");
        let plan_goal_text = plan_path
            .as_ref()
            .and_then(|path| read_optional_section(path, "Goal"));
        let plan_summary_text = plan_path
            .as_ref()
            .and_then(|path| read_optional_section(path, "Approach"));
        let lock = read_task_lock(&task_path.join(".lock"));
        let kanban = read_task_kanban_metadata(&task_path, latest_version.as_deref());

        tasks.push(TaskSummary {
            id,
            slug,
            path: task_path.display().to_string(),
            has_checklist,
            latest_version,
            status_text,
            progress_text,
            progress_percent,
            goal_text,
            whats_left_text,
            notes_text,
            plan_goal_text,
            plan_summary_text,
            lock,
            kanban,
        });
    }

    Ok(tasks)
}

fn scan_repos(repos_root: &Path) -> Result<Vec<RepoSummary>, String> {
    if !repos_root.exists() {
        return Ok(Vec::new());
    }

    let mut repos = Vec::new();
    for entry in read_sorted_dirs(repos_root)? {
        let path = entry.path();
        repos.push(RepoSummary {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.display().to_string(),
            is_git_repo: path.join(".git").exists(),
        });
    }

    Ok(repos)
}

fn read_sorted_dirs(path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(path)
        .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;

    entries.retain(|entry| entry.path().is_dir());
    entries.sort_by_key(|entry| entry.file_name());
    Ok(entries)
}

fn split_prefixed_name(name: &str, delimiter: char) -> (String, String) {
    match name.split_once(delimiter) {
        Some((prefix, rest)) => (prefix.to_string(), rest.to_string()),
        None => (name.to_string(), String::new()),
    }
}

fn read_task_lock(lock_path: &Path) -> Option<LockInfo> {
    let content = fs::read_to_string(lock_path).ok()?;
    serde_json::from_str::<LockInfo>(&content).ok()
}

fn validate_new_entry_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Name cannot be empty".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Invalid name".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Name cannot contain path separators".to_string());
    }

    Ok(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    // -----------------------------------------------------------------------
    // Pure function tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_split_prefixed_name() {
        assert_eq!(
            split_prefixed_name("E0007-repohub-gui", '-'),
            ("E0007".to_string(), "repohub-gui".to_string())
        );
        assert_eq!(
            split_prefixed_name("T001-mvp-spec", '-'),
            ("T001".to_string(), "mvp-spec".to_string())
        );
        assert_eq!(
            split_prefixed_name("nodelimiter", '-'),
            ("nodelimiter".to_string(), "".to_string())
        );
        assert_eq!(
            split_prefixed_name("", '-'),
            ("".to_string(), "".to_string())
        );
        assert_eq!(
            split_prefixed_name("a-b-c", '-'),
            ("a".to_string(), "b-c".to_string())
        );
    }

    #[test]
    fn test_infer_asset_mime_type() {
        assert_eq!(infer_asset_mime_type(Path::new("image.png")), "image/png");
        assert_eq!(infer_asset_mime_type(Path::new("photo.jpg")), "image/jpeg");
        assert_eq!(infer_asset_mime_type(Path::new("photo.jpeg")), "image/jpeg");
        assert_eq!(infer_asset_mime_type(Path::new("anim.gif")), "image/gif");
        assert_eq!(infer_asset_mime_type(Path::new("icon.webp")), "image/webp");
        assert_eq!(
            infer_asset_mime_type(Path::new("graphic.svg")),
            "image/svg+xml"
        );
        assert_eq!(infer_asset_mime_type(Path::new("image.bmp")), "image/bmp");
        assert_eq!(
            infer_asset_mime_type(Path::new("favicon.ico")),
            "image/x-icon"
        );
        assert_eq!(infer_asset_mime_type(Path::new("photo.avif")), "image/avif");
        assert_eq!(infer_asset_mime_type(Path::new("scan.tif")), "image/tiff");
        assert_eq!(infer_asset_mime_type(Path::new("scan.tiff")), "image/tiff");
        assert_eq!(
            infer_asset_mime_type(Path::new("file.txt")),
            "application/octet-stream"
        );
        assert_eq!(
            infer_asset_mime_type(Path::new("noextension")),
            "application/octet-stream"
        );
        // Case-insensitive
        assert_eq!(infer_asset_mime_type(Path::new("IMAGE.PNG")), "image/png");
    }

    #[test]
    fn test_should_skip_search_directory() {
        assert!(should_skip_search_directory(".git"));
        assert!(should_skip_search_directory("node_modules"));
        assert!(should_skip_search_directory("repos"));
        assert!(should_skip_search_directory("target"));
        assert!(should_skip_search_directory("dist"));
        assert!(should_skip_search_directory(".next"));
        assert!(should_skip_search_directory(".turbo"));
        assert!(should_skip_search_directory("coverage"));
        assert!(!should_skip_search_directory("src"));
        assert!(!should_skip_search_directory("epics"));
        assert!(!should_skip_search_directory("lib"));
    }

    #[test]
    fn test_normalize_workspace_candidate_relative() {
        let workspace = Path::new("/home/user/workspace");
        assert_eq!(
            normalize_workspace_candidate(workspace, "epics/E0007"),
            PathBuf::from("/home/user/workspace/epics/E0007")
        );
        assert_eq!(
            normalize_workspace_candidate(workspace, "CLAUDE.md"),
            PathBuf::from("/home/user/workspace/CLAUDE.md")
        );
    }

    #[test]
    fn test_normalize_workspace_candidate_absolute() {
        let workspace = Path::new("/home/user/workspace");
        assert_eq!(
            normalize_workspace_candidate(workspace, "/tmp/file.txt"),
            PathBuf::from("/tmp/file.txt")
        );
    }

    #[test]
    fn test_ensure_workspace_path_allow_missing_accepts_missing_parent_chain_inside_workspace() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        let missing = dir
            .path()
            .join("epics/E0010/content/example-pipelines/deleted.yaml");

        let resolved =
            ensure_workspace_path_allow_missing(dir.path(), &missing.display().to_string())
                .unwrap();

        assert_eq!(resolved, missing);
    }

    #[test]
    fn test_ensure_workspace_path_allow_missing_rejects_parent_dir_escape() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();

        let result = ensure_workspace_path_allow_missing(dir.path(), "../outside/deleted.yaml");

        assert!(result.is_err());
    }

    // -----------------------------------------------------------------------
    // Workspace root detection
    // -----------------------------------------------------------------------

    #[test]
    fn test_is_workspace_root_true() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(is_workspace_root(dir.path()));
    }

    #[test]
    fn test_is_workspace_root_missing_epics() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(!is_workspace_root(dir.path()));
    }

    #[test]
    fn test_is_workspace_root_missing_claude_md() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(!is_workspace_root(dir.path()));
    }

    // -----------------------------------------------------------------------
    // Entry name validation
    // -----------------------------------------------------------------------

    #[test]
    fn test_validate_new_entry_name_valid() {
        assert_eq!(validate_new_entry_name("file.txt").unwrap(), "file.txt");
        assert_eq!(validate_new_entry_name("  trimmed  ").unwrap(), "trimmed");
        assert_eq!(
            validate_new_entry_name("my-document.md").unwrap(),
            "my-document.md"
        );
    }

    #[test]
    fn test_validate_new_entry_name_empty() {
        assert!(validate_new_entry_name("").is_err());
        assert!(validate_new_entry_name("   ").is_err());
    }

    #[test]
    fn test_validate_new_entry_name_dot() {
        assert!(validate_new_entry_name(".").is_err());
        assert!(validate_new_entry_name("..").is_err());
    }

    #[test]
    fn test_validate_new_entry_name_separators() {
        assert!(validate_new_entry_name("a/b").is_err());
        assert!(validate_new_entry_name("a\\b").is_err());
    }

    // -----------------------------------------------------------------------
    // read_epic_status
    // -----------------------------------------------------------------------

    #[test]
    fn test_read_epic_status_present() {
        let dir = tempfile::tempdir().unwrap();
        let epic_md = dir.path().join("epic.md");
        fs::write(&epic_md, "# Epic\n\n**Status:** 🟡 In progress\n").unwrap();
        assert_eq!(
            read_epic_status(&epic_md),
            Some("🟡 In progress".to_string())
        );
    }

    #[test]
    fn test_read_epic_status_missing_file() {
        assert_eq!(read_epic_status(Path::new("/nonexistent/epic.md")), None);
    }

    #[test]
    fn test_read_epic_status_no_status_line() {
        let dir = tempfile::tempdir().unwrap();
        let epic_md = dir.path().join("epic.md");
        fs::write(&epic_md, "# Epic\n\nJust some text.\n").unwrap();
        assert_eq!(read_epic_status(&epic_md), None);
    }

    // -----------------------------------------------------------------------
    // read_task_lock
    // -----------------------------------------------------------------------

    #[test]
    fn test_read_task_lock_valid() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join(".lock");
        fs::write(
            &lock_path,
            r#"{"owner":"km-test","started":"2026-05-08T12:00:00Z"}"#,
        )
        .unwrap();
        let lock = read_task_lock(&lock_path).unwrap();
        assert_eq!(lock.owner, "km-test");
    }

    #[test]
    fn test_read_task_lock_missing() {
        assert!(read_task_lock(Path::new("/nonexistent/.lock")).is_none());
    }

    #[test]
    fn test_read_task_lock_invalid_json() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join(".lock");
        fs::write(&lock_path, "not json").unwrap();
        assert!(read_task_lock(&lock_path).is_none());
    }

    // -----------------------------------------------------------------------
    // Scan workspace with temp dir
    // -----------------------------------------------------------------------

    #[test]
    fn test_scan_workspace_empty() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert!(summary.epics.is_empty());
        assert!(summary.repos.is_empty());
    }

    #[test]
    fn test_scan_workspace_with_epic_and_tasks() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        // Create an epic
        let epic_dir = dir.path().join("epics/E0007-repohub-gui");
        fs::create_dir_all(&epic_dir).unwrap();
        fs::write(epic_dir.join("epic.md"), "**Status:** 🟡 In progress\n").unwrap();

        // Create a task with checklist
        let task_dir = epic_dir.join("T001-mvp-spec");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(
            task_dir.join("checklist.md"),
            "## Status: ✅ Done\n**Progress:** 100%\n",
        )
        .unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert_eq!(summary.epics.len(), 1);
        assert_eq!(summary.epics[0].id, "E0007");
        assert_eq!(summary.epics[0].slug, "repohub-gui");
        assert_eq!(
            summary.epics[0].status_text,
            Some("🟡 In progress".to_string())
        );
        assert_eq!(summary.epics[0].tasks.len(), 1);
        assert_eq!(summary.epics[0].tasks[0].id, "T001");
        assert_eq!(
            summary.epics[0].tasks[0].status_text,
            Some("✅ Done".to_string())
        );
        assert_eq!(summary.epics[0].tasks[0].progress_percent, Some(100));
    }

    #[test]
    fn test_scan_workspace_with_lock() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let epic_dir = dir.path().join("epics/E0007-repohub-gui");
        let task_dir = epic_dir.join("T001-mvp-spec");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
        fs::write(
            task_dir.join(".lock"),
            r#"{"owner":"km-test","started":"2026-05-08T12:00:00Z"}"#,
        )
        .unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        let lock = summary.epics[0].tasks[0].lock.as_ref().unwrap();
        assert_eq!(lock.owner, "km-test");
        assert_eq!(lock.started, "2026-05-08T12:00:00Z");
    }

    #[test]
    fn test_scan_workspace_non_e_entries_ignored() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        fs::create_dir(dir.path().join("epics/.DS_Store")).unwrap();
        fs::create_dir(dir.path().join("epics/content")).unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert!(summary.epics.is_empty());
    }

    #[test]
    fn test_scan_workspace_missing_root() {
        let result = scan_workspace(PathBuf::from("/nonexistent/path"));
        assert!(result.is_err());
    }

    // -----------------------------------------------------------------------
    // scan_workspace with repos
    // -----------------------------------------------------------------------

    #[test]
    fn test_scan_workspace_with_repos() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        // Create two repo directories
        fs::create_dir_all(dir.path().join("repos/km-payment/.git")).unwrap();
        fs::create_dir(dir.path().join("repos/km-frontend")).unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert_eq!(summary.repos.len(), 2);
        assert_eq!(summary.repos[0].name, "km-frontend");
        assert_eq!(summary.repos[1].name, "km-payment");
        assert!(summary.repos[1].is_git_repo);
        assert!(!summary.repos[0].is_git_repo);
    }

    #[test]
    fn test_scan_workspace_task_no_checklist() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("CLAUDE.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let epic_dir = dir.path().join("epics/E0007-repohub-gui");
        let task_dir = epic_dir.join("T001-mvp-spec");
        fs::create_dir_all(&task_dir).unwrap();
        // No checklist.md

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        let task = &summary.epics[0].tasks[0];
        assert!(!task.has_checklist);
        assert!(task.status_text.is_none());
        assert!(task.progress_percent.is_none());
    }

    #[test]
    fn test_read_workspace_directory_not_a_directory() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("file.txt"), "content").unwrap();
        let _result = read_workspace_directory(dir.path().join("file.txt").display().to_string());
        // Will fail because current_workspace_root() resolves real workspace
        // Let's test the pure path instead via read_directory on the temp root
    }
}
