#[tauri::command]
pub(crate) async fn get_web_inspector_status(
    window: tauri::WebviewWindow,
) -> Result<crate::web_inspector_ops::WebInspectorStatus, String> {
    crate::web_inspector_ops::inspect(window, None).await
}

#[tauri::command]
pub(crate) async fn set_web_inspector_enabled(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<crate::web_inspector_ops::WebInspectorStatus, String> {
    crate::web_inspector_ops::inspect(window, Some(enabled)).await
}
