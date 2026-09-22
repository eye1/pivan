//! Selected-root ownership and setup sequencing. Successful persistence precedes
//! scanning and runtime publication; failures do not roll back earlier effects.
//! Watcher/maintenance replacement is transport composition, not this capability.
use pivan_domain::workspace::lifecycle::{
    WorkspaceClonePlan, WorkspaceCloneResult, WorkspaceScaffoldPlan, WorkspaceValidationResult,
};
use pivan_domain::workspace::WorkspaceSummary;
use std::path::{Path, PathBuf};

/// Selection storage includes native format/legacy-read diagnostics. Reads may
/// restore a validated legacy selection, exactly as the existing adapter does.
pub trait Selection {
    fn runtime_root(&self) -> Option<PathBuf>;
    fn compatible_root(&self, root: &Path) -> bool;
    fn persisted_root(&self) -> Option<PathBuf>;
    fn publish_runtime(&self, root: PathBuf);
    fn environment_root(&self) -> Option<String>;
    fn resolve_environment_root(&self, path: &Path) -> Result<PathBuf, String>;
    fn validate(&self, root: &Path) -> WorkspaceValidationResult;
    fn persist(&self, root: &Path) -> Result<(), String>;
    fn scan(&self, root: PathBuf) -> Result<WorkspaceSummary, String>;
    fn clear_persisted(&self) -> Result<(), String>;
    fn clear_runtime(&self);
}

pub fn current_root(io: &impl Selection, allow_environment: bool) -> Result<PathBuf, String> {
    if let Some(root) = io.runtime_root() {
        if io.compatible_root(&root) {
            return Ok(root);
        }
    }
    if let Some(root) = io.persisted_root() {
        if io.compatible_root(&root) {
            io.publish_runtime(root.clone());
            return Ok(root);
        }
    }
    if allow_environment {
        if let Some(root) = io.environment_root() {
            if !root.trim().is_empty() {
                return io
                    .resolve_environment_root(Path::new(&root))
                    .map_err(|err| format!("PIVAN_WORKSPACE_ROOT is set but invalid: {}", err));
            }
        }
    }
    Err("No Pivan workspace is selected. Use startup setup to connect, clone, or create a workspace.".to_string())
}

fn persist_scan_publish(io: &impl Selection, root: PathBuf) -> Result<WorkspaceSummary, String> {
    io.persist(&root)?;
    let summary = io.scan(root.clone())?;
    io.publish_runtime(root);
    Ok(summary)
}

pub fn select(io: &impl Selection, candidate: PathBuf) -> Result<WorkspaceSummary, String> {
    let validation = io.validate(&candidate);
    if !validation.valid {
        return Err(format!(
            "Selected folder is not a compatible Pivan workspace: {}",
            validation.errors.join("; ")
        ));
    }
    persist_scan_publish(io, candidate)
}

pub fn clear(io: &impl Selection) -> Result<(), String> {
    io.clear_persisted()?;
    io.clear_runtime();
    Ok(())
}

/// Concrete clone process and generated scaffold resources stay outer. Plans are
/// freshly observed at execution, never reusable authorization tokens. Partial
/// artifacts survive every failure; this interface provides no rollback action.
pub trait Setup: Selection {
    fn expand_target(&self, raw: &str) -> PathBuf;
    fn clone_plan(&self, target: PathBuf, remote: String) -> WorkspaceClonePlan;
    fn scaffold_plan(&self, target: PathBuf) -> WorkspaceScaffoldPlan;
    fn run_clone(&self, target: &Path, remote: &str) -> Result<(), String>;
    fn materialize_scaffold(&self, target: &Path) -> Result<(), String>;
    fn initialize_git(&self, target: &Path) -> Result<(), String>;
}

pub fn create_scaffold(
    io: &impl Setup,
    raw: &str,
    confirmed: bool,
) -> Result<WorkspaceSummary, String> {
    if !confirmed {
        return Err(
            "Workspace scaffold requires explicit confirmation before creating files".to_string(),
        );
    }
    let target = io.expand_target(raw);
    let plan = io.scaffold_plan(target.clone());
    if !plan.can_create {
        return Err(format!(
            "Workspace scaffold is not ready: {}",
            plan.errors.join("; ")
        ));
    }
    io.materialize_scaffold(&target)?;
    io.initialize_git(&target)?;
    let validation = io.validate(&target);
    if !validation.valid {
        return Err(format!(
            "Created scaffold did not validate as a Pivan workspace: {}",
            validation.errors.join("; ")
        ));
    }
    persist_scan_publish(io, target)
}

pub fn clone_workspace(
    io: &impl Setup,
    raw: &str,
    remote: String,
    confirmed: bool,
) -> Result<WorkspaceCloneResult, String> {
    if !confirmed {
        return Err("Clone requires explicit confirmation before running git clone".to_string());
    }
    let target = io.expand_target(raw);
    let plan = io.clone_plan(target.clone(), remote.clone());
    if !plan.can_clone {
        return Err(format!(
            "Workspace clone is not ready: {}",
            plan.errors.join("; ")
        ));
    }
    io.run_clone(&target, &remote)?;
    finalize_clone(io, target)
}

pub fn finalize_clone(
    io: &impl Selection,
    target: PathBuf,
) -> Result<WorkspaceCloneResult, String> {
    let validation = io.validate(&target);
    let workspace = if validation.valid {
        Some(persist_scan_publish(io, target.clone())?)
    } else {
        None
    };
    Ok(WorkspaceCloneResult {
        target_path: target.display().to_string(),
        selected: workspace.is_some(),
        validation,
        workspace,
    })
}

/// Fresh filesystem facts and bounded manifest preview, not a generic repository.
pub trait SetupFacts {
    fn target_exists(&self, path: &Path) -> bool;
    fn target_is_directory(&self, path: &Path) -> bool;
    fn target_is_empty(&self, path: &Path) -> bool;
    fn validate_existing(&self, path: &Path) -> WorkspaceValidationResult;
    fn scaffold_preview(&self) -> ScaffoldPreview;
}

pub struct ScaffoldPreview {
    pub entries: Vec<pivan_domain::workspace::lifecycle::WorkspaceScaffoldPreviewEntry>,
    pub file_count: usize,
    pub directory_count: usize,
}

pub fn build_clone_plan(
    io: &impl SetupFacts,
    target: PathBuf,
    remote: String,
) -> WorkspaceClonePlan {
    let mut errors = Vec::new();
    let target_exists = io.target_exists(&target);
    if let Err(error) = pivan_domain::workspace::lifecycle::repository_name_from_remote(&remote) {
        errors.push(error);
    }
    if target.as_os_str().is_empty() {
        errors.push("Target path is required".to_string());
    }
    if target_exists {
        let validation = io.validate_existing(&target);
        if validation.valid {
            errors.push("Target path already contains a compatible Pivan workspace; select it instead of cloning".to_string());
        } else {
            errors.push(format!(
                "Target path already exists and is not a valid workspace: {}",
                target.display()
            ));
        }
    }

    let parent_path = target
        .parent()
        .map(|parent| parent.display().to_string())
        .unwrap_or_default();
    if parent_path.is_empty() {
        errors.push(format!(
            "Target path has no parent directory: {}",
            target.display()
        ));
    }

    WorkspaceClonePlan {
        command: pivan_domain::workspace::lifecycle::clone_command(&remote, &target),
        remote,
        target_path: target.display().to_string(),
        parent_path,
        target_exists,
        can_clone: errors.is_empty(),
        errors,
    }
}

pub fn build_scaffold_plan(io: &impl SetupFacts, target: PathBuf) -> WorkspaceScaffoldPlan {
    let mut errors = Vec::new();
    let target_exists = io.target_exists(&target);
    let target_empty = if target_exists && io.target_is_directory(&target) {
        io.target_is_empty(&target)
    } else {
        false
    };

    if target.as_os_str().is_empty() {
        errors.push("Target path is required".to_string());
    }
    if target_exists && !io.target_is_directory(&target) {
        errors.push(format!(
            "Target path is not a directory: {}",
            target.display()
        ));
    } else if target_exists && !target_empty {
        errors.push(format!(
            "Target folder is not empty; choose a nonexistent or empty folder: {}",
            target.display()
        ));
    }

    let parent_path = target
        .parent()
        .map(|parent| parent.display().to_string())
        .unwrap_or_default();
    if parent_path.is_empty() {
        errors.push(format!(
            "Target path has no parent directory: {}",
            target.display()
        ));
    } else if let Some(parent) = target.parent() {
        if !io.target_exists(parent) {
            errors.push(format!(
                "Parent folder does not exist: {}",
                parent.display()
            ));
        } else if !io.target_is_directory(parent) {
            errors.push(format!(
                "Parent path is not a directory: {}",
                parent.display()
            ));
        }
    }

    let preview = io.scaffold_preview();

    WorkspaceScaffoldPlan {
        target_path: target.display().to_string(),
        parent_path,
        can_create: errors.is_empty(),
        target_exists,
        target_empty,
        file_count: preview.file_count,
        directory_count: preview.directory_count,
        entries: preview.entries,
        errors,
    }
}
