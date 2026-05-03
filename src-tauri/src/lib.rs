mod git_ops;
mod harness_bridge;
mod task_metadata;
mod terminal_ops;

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

use harness_bridge::{start_harness_bridge, HarnessBridgeState, HarnessBridgeStatus};
use task_metadata::{find_latest_version_name, read_task_status};
use terminal_ops::{TerminalSessionInfo, TerminalState};

const MAX_FILE_SIZE: u64 = 50 * 1024 * 1024; // 50 MB — guard against reading huge binaries over IPC

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileTreeEntry {
    name: String,
    path: String,
    is_directory: bool,
    is_file: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileSearchResult {
    name: String,
    path: String,
    relative_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceSummary {
    root: String,
    epics: Vec<EpicSummary>,
    repos: Vec<RepoSummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EpicSummary {
    id: String,
    slug: String,
    path: String,
    status_text: Option<String>,
    tasks: Vec<TaskSummary>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LockInfo {
    owner: String,
    started: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskSummary {
    id: String,
    slug: String,
    path: String,
    has_checklist: bool,
    latest_version: Option<String>,
    status_text: Option<String>,
    progress_text: Option<String>,
    progress_percent: Option<u8>,
    lock: Option<LockInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepoSummary {
    name: String,
    path: String,
    is_git_repo: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitChangedFile {
    path: String,
    repo_relative_path: String,
    status: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitRepoStatus {
    repo_root: String,
    branch: Option<String>,
    files: Vec<GitChangedFile>,
}


#[tauri::command]
fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    let root_path = current_workspace_root()?;
    scan_workspace(root_path)
}

#[tauri::command]
fn read_workspace_directory(path: String) -> Result<Vec<FileTreeEntry>, String> {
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

#[tauri::command]
fn read_workspace_file(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    let size = file_path.metadata().map(|m| m.len()).unwrap_or(0);
    if size > MAX_FILE_SIZE {
        return Err(format!("File too large to open ({} MB)", size / 1024 / 1024));
    }

    fs::read_to_string(&file_path)
        .map_err(|err| format!("Failed to read {}: {}", file_path.display(), err))
}

#[tauri::command]
fn read_workspace_asset_data_url(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    let size = file_path.metadata().map(|m| m.len()).unwrap_or(0);
    if size > MAX_FILE_SIZE {
        return Err(format!("File too large to open ({} MB)", size / 1024 / 1024));
    }

    let bytes = fs::read(&file_path)
        .map_err(|err| format!("Failed to read {}: {}", file_path.display(), err))?;
    let mime_type = infer_asset_mime_type(&file_path);
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);

    Ok(format!("data:{};base64,{}", mime_type, encoded))
}

#[tauri::command]
fn open_workspace_path_in_default_app(path: String) -> Result<(), String> {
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
        Err(format!("Default app open command failed for {}", file_path.display()))
    }
}

#[tauri::command]
fn search_workspace_files(query: String, limit: Option<usize>) -> Result<Vec<FileSearchResult>, String> {
    let workspace_root = current_workspace_root()?;
    let trimmed_query = query.trim().to_lowercase();
    if trimmed_query.is_empty() {
        return Ok(Vec::new());
    }

    let mut results = Vec::new();
    let max_results = limit.unwrap_or(80).clamp(1, 500);
    collect_workspace_file_search_results(&workspace_root, &workspace_root, &trimmed_query, max_results, &mut results)?;
    results.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(results)
}

#[tauri::command]
fn write_workspace_file(path: String, content: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.exists() {
        return Err(format!("File does not exist: {}", file_path.display()));
    }

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    if content.len() as u64 > MAX_FILE_SIZE {
        return Err(format!("Content too large to write ({} MB)", content.len() / 1024 / 1024));
    }

    fs::write(&file_path, content)
        .map_err(|err| format!("Failed to write {}: {}", file_path.display(), err))
}

#[tauri::command]
fn create_workspace_directory(parent_path: String, name: String) -> Result<String, String> {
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

#[tauri::command]
fn create_workspace_file(parent_path: String, name: String, content: Option<String>) -> Result<String, String> {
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

#[tauri::command]
fn delete_workspace_entry(path: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let target_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;

    if target_path == workspace_root {
        return Err("Refusing to delete workspace root".to_string());
    }

    if target_path.is_dir() {
        fs::remove_dir_all(&target_path)
            .map_err(|err| format!("Failed to delete directory {}: {}", target_path.display(), err))?;
    } else if target_path.is_file() {
        fs::remove_file(&target_path)
            .map_err(|err| format!("Failed to delete file {}: {}", target_path.display(), err))?;
    } else {
        return Err(format!("Path does not exist: {}", target_path.display()));
    }

    Ok(())
}

#[tauri::command]
fn list_git_changes(path: Option<String>) -> Result<Option<GitRepoStatus>, String> {
    git_ops::list_git_changes(path)
}

#[tauri::command]
fn read_git_head_file(path: String) -> Result<Option<String>, String> {
    git_ops::read_git_head_file(path)
}

#[tauri::command]
fn get_harness_bridge_status(
    state: State<HarnessBridgeState>,
) -> Result<Option<HarnessBridgeStatus>, String> {
    harness_bridge::get_harness_bridge_status(state)
}

#[tauri::command]
fn create_terminal_session(
    cwd: Option<String>,
    app: AppHandle,
    state: State<TerminalState>,
) -> Result<TerminalSessionInfo, String> {
    terminal_ops::create_terminal_session(cwd, app, state)
}

#[tauri::command]
fn terminal_write(
    session_id: u32,
    data: String,
    state: State<TerminalState>,
) -> Result<(), String> {
    terminal_ops::terminal_write(session_id, data, state)
}

#[tauri::command]
fn resize_terminal_session(
    session_id: u32,
    cols: u16,
    rows: u16,
    state: State<TerminalState>,
) -> Result<(), String> {
    terminal_ops::resize_terminal_session(session_id, cols, rows, state)
}

#[tauri::command]
fn close_terminal_session(session_id: u32, state: State<TerminalState>) -> Result<(), String> {
    terminal_ops::close_terminal_session(session_id, state)
}

pub(crate) fn current_workspace_root() -> Result<PathBuf, String> {
    let current_dir =
        env::current_dir().map_err(|err| format!("Failed to read current directory: {}", err))?;
    resolve_workspace_root(&current_dir)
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

pub(crate) fn ensure_workspace_path(workspace_root: &Path, requested_path: &str) -> Result<PathBuf, String> {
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

fn ensure_workspace_path_allow_missing(workspace_root: &Path, requested_path: &str) -> Result<PathBuf, String> {
    let normalized = normalize_workspace_candidate(workspace_root, requested_path);
    if normalized.exists() {
        return ensure_workspace_path(workspace_root, requested_path);
    }

    let canonical_root = workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?;

    let parent = normalized
        .parent()
        .ok_or_else(|| format!("Failed to resolve parent for path {}", normalized.display()))?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;

    if !canonical_parent.starts_with(&canonical_root) {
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

    let mut entries = fs::read_dir(current_path)
        .map_err(|err| format!("Failed to read {}: {}", current_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", current_path.display(), err))?;
    entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());

    for entry in entries {
        if results.len() >= max_results {
            break;
        }

        let file_name = entry.file_name().to_string_lossy().to_string();
        let entry_path = entry.path();
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };

        if metadata.is_dir() {
            if should_skip_search_directory(&file_name) {
                continue;
            }

            collect_workspace_file_search_results(workspace_root, &entry_path, query, max_results, results)?;
            continue;
        }

        if !metadata.is_file() {
            continue;
        }

        let relative_path = entry_path
            .strip_prefix(workspace_root)
            .map(|path| path.display().to_string())
            .unwrap_or_else(|_| entry_path.display().to_string());
        let file_name_lower = file_name.to_lowercase();

        if file_name_lower.contains(query) {
            results.push(FileSearchResult {
                name: file_name,
                path: entry_path.display().to_string(),
                relative_path,
            });
        }
    }

    Ok(())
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

fn scan_tasks(epic_path: &Path) -> Result<Vec<TaskSummary>, String> {
    let mut tasks = Vec::new();

    for entry in read_sorted_dirs(epic_path)? {
        let file_name = entry.file_name().to_string_lossy().to_string();

        if !file_name.starts_with('T') {
            continue;
        }

        let task_path = entry.path();
        let (id, slug) = split_prefixed_name(&file_name, '-');
        let checklist_path = task_path.join("checklist.md");
        let has_checklist = checklist_path.exists();
        let latest_version = find_latest_version_name(&task_path)?;
        let (status_text, progress_text, progress_percent) = if has_checklist {
            read_task_status(&checklist_path)
        } else {
            (None, None, None)
        };
        let lock = read_task_lock(&task_path.join(".lock"));

        tasks.push(TaskSummary {
            id,
            slug,
            path: task_path.display().to_string(),
            has_checklist,
            latest_version,
            status_text,
            progress_text,
            progress_percent,
            lock,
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .menu(|app| {
            let menu = tauri::menu::Menu::new(app)?;
            #[cfg(target_os = "macos")]
            {
                let app_submenu = tauri::menu::SubmenuBuilder::new(app, &app.package_info().name)
                    .about(None)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;
                menu.append(&app_submenu)?;

                let edit_submenu = tauri::menu::SubmenuBuilder::new(app, "Edit")
                    .cut()
                    .copy()
                    .paste()
                    .separator()
                    .select_all()
                    .separator()
                    .undo()
                    .redo()
                    .build()?;
                menu.append(&edit_submenu)?;
            }
            Ok(menu)
        })
        .manage(TerminalState::default())
        .manage(HarnessBridgeState {
            status: Mutex::new(None),
        })
        .setup(|app| {
            let workspace_root = current_workspace_root()?;
            let status = start_harness_bridge(app.handle().clone(), workspace_root)?;
            let bridge_state = app.state::<HarnessBridgeState>();
            let mut current = bridge_state
                .status
                .lock()
                .map_err(|_| "Failed to lock harness bridge state".to_string())?;
            *current = Some(status);
            Ok(())
        })
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Ok(root) = current_workspace_root() {
                    let _ = fs::remove_file(root.join(".repohub-gui-bridge.json"));
                }
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            scan_current_workspace,
            read_workspace_directory,
            read_workspace_file,
            read_workspace_asset_data_url,
            open_workspace_path_in_default_app,
            write_workspace_file,
            search_workspace_files,
            create_workspace_directory,
            create_workspace_file,
            delete_workspace_entry,
            list_git_changes,
            read_git_head_file,
            get_harness_bridge_status,
            create_terminal_session,
            terminal_write,
            resize_terminal_session,
            close_terminal_session
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
