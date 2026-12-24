use std::time::Instant;

use tauri::{AppHandle, State};

use crate::core::models::{
    OpenDetachedWindowResult, StoragePathsInfo, UpdateCheckResult, UpdateDownloadResult,
    WorkspaceTab,
};
use crate::error::AppError;
use crate::platform::updater;
use crate::platform::window_mgr::open_or_switch_detached_window;
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub async fn open_detached_window(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    tab: WorkspaceTab,
) -> Result<OpenDetachedWindowResult, AppError> {
    let t0 = Instant::now();
    let res = open_or_switch_detached_window(&app, &state, &project_id, tab);
    match &res {
        Ok(r) => state.log_event(
            "INFO",
            "cmd:open_detached_window",
            &format!("tab={tab:?} opened={} replaced={} ({}ms)", r.opened, r.replaced, t0.elapsed().as_millis()),
        ),
        Err(e) => state.log_event(
            "ERROR",
            "cmd:open_detached_window",
            &format!("failed: {e} ({}ms)", t0.elapsed().as_millis()),
        ),
    }
    res
}

#[tauri::command]
#[specta::specta]
pub fn get_storage_paths(state: State<'_, AppState>) -> Result<StoragePathsInfo, AppError> {
    Ok(state.paths.clone())
}

#[tauri::command]
#[specta::specta]
pub async fn check_for_updates(state: State<'_, AppState>) -> Result<UpdateCheckResult, AppError> {
    let t0 = Instant::now();
    let result = updater::check_for_updates().await;
    let level = if matches!(result.status, crate::core::models::UpdateCheckStatus::Error) {
        "WARN"
    } else {
        "INFO"
    };
    state.log_event(
        level,
        "cmd:check_for_updates",
        &format!(
            "status={:?} latest={:?} ({}ms)",
            result.status,
            result.latest_version,
            t0.elapsed().as_millis()
        ),
    );
    Ok(result)
}

#[tauri::command]
#[specta::specta]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    asset_name: String,
) -> Result<UpdateDownloadResult, AppError> {
    let t0 = Instant::now();
    let res = updater::download_update(&app, &state.update_cancel_flag, &download_url, &asset_name).await;
    match &res {
        Ok(r) => state.log_event(
            "INFO",
            "cmd:download_update",
            &format!("canceled={} size={:?} ({}ms)", r.canceled, r.file_size, t0.elapsed().as_millis()),
        ),
        Err(e) => state.log_event(
            "ERROR",
            "cmd:download_update",
            &format!("failed: {e} ({}ms)", t0.elapsed().as_millis()),
        ),
    }
    res
}

#[tauri::command]
#[specta::specta]
pub fn cancel_update_download(state: State<'_, AppState>) -> Result<(), AppError> {
    updater::cancel_update_download(&state.update_cancel_flag);
    state.log_event("INFO", "cmd:cancel_update_download", "requested");
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn install_downloaded_update(
    app: AppHandle,
    state: State<'_, AppState>,
    installer_path: String,
) -> Result<(), AppError> {
    state.log_event("INFO", "cmd:install_downloaded_update", "launching installer");
    updater::install_downloaded_update(&app, &state, &installer_path)
}

#[tauri::command]
#[specta::specta]
pub fn open_external_url(url: String) -> Result<(), AppError> {
    updater::open_external_url(&url)
}
