use crate::workspace_ops::{template_drift, template_repair};

#[tauri::command]
pub(crate) async fn check_workspace_template_drift(
    workspace_path: String,
) -> Result<template_drift::WorkspaceOwnedTemplateDriftReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        template_drift::run_workspace_template_check(&workspace_path)
    })
    .await
    .map_err(|err| format!("Workspace template check job failed to join: {err}"))?
}

#[tauri::command]
pub(crate) async fn get_workspace_template_repair_facts(
    workspace_path: String,
) -> Result<template_repair::RepairFacts, String> {
    tauri::async_runtime::spawn_blocking(move || template_repair::observe(&workspace_path))
        .await
        .map_err(|error| format!("Template repair observation job failed: {error}"))?
}
