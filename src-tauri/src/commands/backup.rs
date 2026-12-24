use std::path::PathBuf;

use chrono::{Local, TimeZone};
use tauri::{AppHandle, State, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::core::models::{
    DataBackupResult, DataChangedEvent, DataChangedScope, DataImportResult,
};
use crate::error::AppError;
use crate::platform::window_mgr::{broadcast_data_changed, close_detached_window};
use crate::state::AppState;
use crate::storage::backup::{
    export_archive_to_path, format_backup_timestamp, import_archive_from_inspected,
    inspect_backup_archive,
};

fn format_timestamp_ms(ms: i64) -> String {
    match Local.timestamp_millis_opt(ms).single() {
        Some(dt) => dt.format("%Y-%m-%d %H:%M:%S").to_string(),
        None => "未知".to_string(),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn export_all_data(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
) -> Result<DataBackupResult, AppError> {
    let default_name = format!("devmemo-backup-{}.zip", format_backup_timestamp());
    let dialog_app = app.clone();
    let dialog_win = window.clone();

    let chosen_path: Option<PathBuf> = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title("导出全量数据备份包")
            .set_file_name(&default_name)
            .add_filter("DevMemo 数据备份包 (*.zip)", &["zip"])
            .set_parent(&dialog_win)
            .blocking_save_file()
            .and_then(|fp| fp.into_path().ok())
    })
    .await
    .map_err(|e| AppError::platform(format!("保存对话框任务异常中断: {e}")))?;

    let Some(output_path) = chosen_path else {
        return Ok(DataBackupResult {
            canceled: true,
            file_path: None,
            project_count: None,
            attachment_count: None,
            error: None,
        });
    };

    let data_dir = PathBuf::from(&state.paths.data_dir);
    let t0 = std::time::Instant::now();
    let result = state.with_store(|store| export_archive_to_path(store, &data_dir, &output_path));
    match result {
        Ok(res) => {
            state.log_event(
                "INFO",
                "cmd:export_all_data",
                &format!(
                    "projects={:?} attachments={:?} ({}ms)",
                    res.project_count,
                    res.attachment_count,
                    t0.elapsed().as_millis()
                ),
            );
            Ok(res)
        }
        Err(err) => {
            state.log_event(
                "ERROR",
                "cmd:export_all_data",
                &format!("failed: {err} ({}ms)", t0.elapsed().as_millis()),
            );
            Ok(DataBackupResult {
                canceled: false,
                file_path: Some(output_path.to_string_lossy().to_string()),
                project_count: None,
                attachment_count: None,
                error: Some(err.to_string()),
            })
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn import_all_data(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
) -> Result<DataImportResult, AppError> {
    let dialog_app = app.clone();
    let dialog_win = window.clone();

    let chosen_path: Option<PathBuf> = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title("选择 DevMemo 全量数据备份包")
            .add_filter("DevMemo 数据备份包 (*.zip)", &["zip"])
            .set_parent(&dialog_win)
            .blocking_pick_file()
            .and_then(|fp| fp.into_path().ok())
    })
    .await
    .map_err(|e| AppError::platform(format!("打开对话框任务异常中断: {e}")))?;

    let Some(zip_path) = chosen_path else {
        return Ok(DataImportResult {
            canceled: true,
            file_path: None,
            project_count: None,
            attachment_count: None,
            pre_import_backup_dir: None,
            error: None,
        });
    };

    let data_dir = PathBuf::from(&state.paths.data_dir);
    let db_path = PathBuf::from(&state.paths.db_path);

    let inspected = match inspect_backup_archive(&zip_path, &data_dir) {
        Ok(info) => info,
        Err(err) => {
            return Ok(DataImportResult {
                canceled: false,
                file_path: Some(zip_path.to_string_lossy().to_string()),
                project_count: None,
                attachment_count: None,
                pre_import_backup_dir: None,
                error: Some(err.to_string()),
            });
        }
    };

    let confirm_detail = format!(
        "即将使用所选备份包覆盖当前设备本地数据\n\n备份版本：{}\n导出时间：{}\n项目数量：{}\n图片数量：{}\n\n导入前将自动在本地 data/ 目录保留一份安全快照（_pre_import_backup_*）。确认继续吗？",
        if inspected.manifest.app_version.trim().is_empty() {
            "未知"
        } else {
            inspected.manifest.app_version.trim()
        },
        format_timestamp_ms(inspected.manifest.exported_at),
        inspected.manifest.project_count,
        inspected.attachment_entries.len(),
    );

    let confirm_app = app.clone();
    let confirm_win = window.clone();
    let confirmed = tauri::async_runtime::spawn_blocking(move || {
        confirm_app
            .dialog()
            .message(confirm_detail)
            .title("确认导入全量备份")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "确认覆盖导入".to_string(),
                "取消".to_string(),
            ))
            .parent(&confirm_win)
            .blocking_show()
    })
    .await
    .map_err(|e| AppError::platform(format!("确认对话框任务异常中断: {e}")))?;

    if !confirmed {
        return Ok(DataImportResult {
            canceled: true,
            file_path: None,
            project_count: None,
            attachment_count: None,
            pre_import_backup_dir: None,
            error: None,
        });
    }

    let t0 = std::time::Instant::now();
    let import_res = {
        let mut guard = state
            .store
            .lock()
            .map_err(|_| AppError::storage("数据库锁已被损坏。"))?;
        import_archive_from_inspected(&mut guard, &data_dir, &db_path, &zip_path, &inspected)
    };

    match import_res {
        Ok(res) => {
            state.log_event(
                "INFO",
                "cmd:import_all_data",
                &format!(
                    "projects={:?} attachments={:?} ({}ms)",
                    res.project_count,
                    res.attachment_count,
                    t0.elapsed().as_millis()
                ),
            );
            close_detached_window(&app, &state);
            broadcast_data_changed(
                &app,
                None,
                DataChangedEvent {
                    scope: DataChangedScope::All,
                    project_id: None,
                },
            );
            Ok(res)
        }
        Err(err) => {
            state.log_event(
                "ERROR",
                "cmd:import_all_data",
                &format!("failed: {err} ({}ms)", t0.elapsed().as_millis()),
            );
            Ok(DataImportResult {
                canceled: false,
                file_path: Some(zip_path.to_string_lossy().to_string()),
                project_count: None,
                attachment_count: None,
                pre_import_backup_dir: None,
                error: Some(err.to_string()),
            })
        }
    }
}
