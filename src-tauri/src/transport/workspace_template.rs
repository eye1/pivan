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
pub(crate) async fn preview_workspace_template_repair(
    workspace_path: String,
) -> Result<template_repair::Preview, String> {
    tauri::async_runtime::spawn_blocking(move || template_repair::preview(&workspace_path))
        .await
        .map_err(|error| format!("Template repair preview job failed: {error}"))?
}

#[tauri::command]
pub(crate) async fn confirm_workspace_template_repair(
    workspace_path: String,
    preview_id: String,
    path: String,
    effect: template_repair::Effect,
) -> Result<template_repair::Outcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        template_repair::confirm(&workspace_path, &preview_id, &path, effect)
    })
    .await
    .map_err(|error| format!("Template repair confirmation job failed: {error}"))?
}
