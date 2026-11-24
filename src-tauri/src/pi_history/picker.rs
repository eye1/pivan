//! Scoped picker admission over durable metadata, never transcript-summary caching.
use super::{catalog, pi_agent_dir};
use pivan_application::pi_history::{SessionCatalog, SessionCatalogMeta};
use serde::Deserialize;
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};

const PAGE_SIZE: usize = 100;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PickerRequest {
    scope: String,
    generation: u64,
    cursor: Option<String>,
    #[serde(default)]
    cancel: bool,
    #[serde(flatten)]
    view: PickerView,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PickerView {
    workspace_root: Option<PathBuf>,
    #[serde(default)]
    epic_filter: EpicFilter,
}

#[derive(Default, Deserialize, Hash)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum EpicFilter {
    #[default]
    All,
    Other,
    Epic {
        #[serde(rename = "epicId")]
        epic_id: String,
    },
}

#[derive(Default)]
struct Scope {
    generation: AtomicU64,
    gate: tauri::async_runtime::Mutex<()>,
}
fn scopes() -> &'static Mutex<HashMap<String, Arc<Scope>>> {
    static SCOPES: OnceLock<Mutex<HashMap<String, Arc<Scope>>>> = OnceLock::new();
    SCOPES.get_or_init(Mutex::default)
}
fn admit(request: &PickerRequest) -> Result<Arc<Scope>, String> {
    if request.scope.is_empty() || request.scope.len() > 128 || request.generation == 0 {
        return Err("Invalid session search lifetime".into());
    }
    let scope = {
        let mut scopes = scopes()
            .lock()
            .map_err(|_| "Session search admission unavailable")?;
        if !scopes.contains_key(&request.scope) && scopes.len() >= 16 {
            scopes.retain(|_, value| Arc::strong_count(value) > 1);
            if scopes.len() >= 16 {
                return Err("Too many active session pickers".into());
            }
        }
        scopes.entry(request.scope.clone()).or_default().clone()
    };
    scope
        .generation
        .fetch_max(request.generation, Ordering::SeqCst);
    Ok(scope)
}

/// Admit before blocking work: obsolete waiters cannot start an import/catalog read.
pub(crate) async fn snapshot(query: String, request: PickerRequest) -> Result<JsonValue, String> {
    let scope = admit(&request)?;
    if request.cancel {
        return Ok(serde_json::json!({"sessions":[]}));
    }
    let guard = scope.gate.lock().await;
    if scope.generation.load(Ordering::SeqCst) != request.generation {
        return Err("Session search superseded".into());
    }
    let work_scope = scope.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let root = pi_agent_dir()?.join("sessions");
        page(
            &root,
            &query,
            request.cursor.as_deref(),
            &request.view,
            &|| work_scope.generation.load(Ordering::SeqCst) != request.generation,
        )
    })
    .await
    .map_err(|error| format!("Failed to load sessions: {error}"))?;
    drop(guard);
    result
}
struct PickerCatalog<'a> {
    paths: Vec<PathBuf>,
    metadata: HashMap<PathBuf, SessionCatalogMeta>,
    cancelled: &'a dyn Fn() -> bool,
}
impl SessionCatalog for PickerCatalog<'_> {
    fn candidates(&self) -> Vec<PathBuf> {
        self.paths.clone()
    }
    fn read_meta(&mut self, path: &Path) -> SessionCatalogMeta {
        self.metadata.get(path).cloned().unwrap_or_default()
    }
    fn cancelled(&self) -> bool {
        (self.cancelled)()
    }
}
fn page(
    root: &Path,
    query: &str,
    cursor: Option<&str>,
    view: &PickerView,
    cancelled: &dyn Fn() -> bool,
) -> Result<JsonValue, String> {
    let mut accounting = catalog::ReadAccounting::default();
    let result = page_with_accounting(root, query, cursor, view, cancelled, &mut accounting);
    // Development-only, one bounded line per request for actual GUI read-accounting.
    // No messages, labels, query text or transcript paths are logged.
    #[cfg(debug_assertions)]
    eprintln!(
        "PIVAN_RESUME_READ_AUDIT catalog_opens={} catalog_bytes={} ok={}",
        accounting.opens,
        accounting.bytes,
        result.is_ok()
    );
    result
}
fn page_with_accounting(
    root: &Path,
    query: &str,
    cursor: Option<&str>,
    view: &PickerView,
    cancelled: &dyn Fn() -> bool,
    accounting: &mut catalog::ReadAccounting,
) -> Result<JsonValue, String> {
    let query = query.trim().to_lowercase();
    let workspace = view
        .workspace_root
        .as_ref()
        .map(|path| {
            if !path.is_absolute() {
                return Err("Invalid Resume workspace".to_owned());
            }
            path.canonicalize()
                .map_err(|_| "Resume workspace unavailable".to_owned())
        })
        .transpose()?;
    if !matches!(view.epic_filter, EpicFilter::All) && workspace.is_none() {
        return Err("Choose a workspace for epic filtering".into());
    }
    if let EpicFilter::Epic { epic_id } = &view.epic_filter {
        let workspace = workspace
            .as_deref()
            .ok_or("Choose a workspace for epic filtering")?;
        if !crate::pi_session_grouping::valid_epic(workspace, epic_id) {
            return Err("Resume epic is no longer available; choose another epic".into());
        }
    }
    let mut entries = catalog::load(root, cancelled, accounting)?;
    let epics = if matches!(view.epic_filter, EpicFilter::All) {
        HashMap::new()
    } else {
        let paths: HashSet<_> = entries.iter().map(|entry| entry.path.clone()).collect();
        crate::pi_session_grouping::picker_epics(
            &root
                .parent()
                .ok_or("Missing Pi agent directory")?
                .join("pivan-session-groups"),
            workspace
                .as_deref()
                .ok_or("Choose a workspace for epic filtering")?,
            &paths,
            cancelled,
        )?
    };
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hash);
    query.hash(&mut hash);
    workspace.hash(&mut hash);
    view.epic_filter.hash(&mut hash);
    // Continuations bind catalog facts and ordered membership. Appends never
    // invalidate names; only a changed order or displayed metadata changes the view.
    for entry in &entries {
        entry.path.hash(&mut hash);
        entry.meta.label.hash(&mut hash);
        entry.meta.session_id.hash(&mut hash);
        entry.meta.last_ts.hash(&mut hash);
        epics.get(&entry.path).hash(&mut hash);
    }
    entries.retain(|entry| match &view.epic_filter {
        EpicFilter::All => true,
        EpicFilter::Other => !epics.contains_key(&entry.path),
        EpicFilter::Epic { epic_id } => epics.get(&entry.path) == Some(epic_id),
    });
    let view = format!("{:016x}", hash.finish());
    let offset = if let Some(cursor) = cursor {
        let (cursor_view, offset) = cursor
            .split_once(':')
            .ok_or("Invalid session page; Retry to refresh")?;
        let offset = offset
            .parse::<usize>()
            .map_err(|_| "Invalid session page; Retry to refresh")?;
        if cursor_view != view || offset == 0 || offset % PAGE_SIZE != 0 || offset > entries.len() {
            return Err("Session list changed; Retry to refresh".into());
        }
        offset
    } else {
        0
    };
    let paths = entries.iter().map(|entry| entry.path.clone()).collect();
    let metadata = entries
        .into_iter()
        .map(|entry| (entry.path, entry.meta))
        .collect();
    let mut catalog = PickerCatalog {
        paths,
        metadata,
        cancelled,
    };
    let (sessions, more) =
        pivan_application::pi_history::session_page(&mut catalog, &query, offset, PAGE_SIZE)?;
    Ok(
        serde_json::json!({"sessions":sessions,"nextCursor":more.then(|| format!("{view}:{}", offset + PAGE_SIZE)),"offset":offset}),
    )
}
#[cfg(test)]
mod epic_tests;
#[cfg(test)]
mod tests;
