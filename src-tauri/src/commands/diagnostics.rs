use std::fs;
use std::path::Path;

use tauri::{AppHandle, Emitter, State, Window};
use tauri_plugin_dialog::DialogExt;

use crate::core::models::{
    DiagnosticLogEntryInput, DiagnosticLogReport, ExportDiagnosticLogResult, LogCollectionState,
};
use crate::error::AppError;
use crate::platform::diagnostics::{fallback_logs_dir, primary_logs_dir};
use crate::platform::updater::{open_external_url, reveal_file_in_explorer};
use crate::platform::window_mgr::{DETACHED_WINDOW_LABEL, MAIN_WINDOW_LABEL};
use crate::state::AppState;

const DIAGNOSTICS_STATE_CHANGED_EVENT: &str = "diagnostics:stateChanged";

fn broadcast_diagnostics_state(app: &AppHandle, state: &LogCollectionState) {
    for label in [MAIN_WINDOW_LABEL, DETACHED_WINDOW_LABEL] {
        let _ = app.emit_to(label, DIAGNOSTICS_STATE_CHANGED_EVENT, state.clone());
    }
}

#[tauri::command]
#[specta::specta]
pub fn get_log_collection_state(state: State<'_, AppState>) -> Result<LogCollectionState, AppError> {
    let logger = state
        .diagnostics
        .lock()
        .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
    Ok(logger.state())
}

#[tauri::command]
#[specta::specta]
pub fn start_log_collection(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LogCollectionState, AppError> {
    let settings_summary = state
        .with_store(|s| s.get_settings())
        .map(|st| {
            format!(
                "theme={:?},font={:?},sort={:?}/{:?},autoCheckUpdates={}",
                st.ui_theme,
                st.ui_font_size,
                st.project_sort_by,
                st.project_sort_order,
                st.auto_check_updates
            )
        })
        .unwrap_or_else(|_| "unavailable".to_string());

    let next_state = {
        let mut logger = state
            .diagnostics
            .lock()
            .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
        logger.start(&state.paths, &settings_summary)
    };
    broadcast_diagnostics_state(&app, &next_state);
    Ok(next_state)
}

#[tauri::command]
#[specta::specta]
pub fn stop_log_collection(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DiagnosticLogReport, AppError> {
    let primary = primary_logs_dir(&state.paths);
    let fallback = fallback_logs_dir();
    let (report, next_state) = {
        let mut logger = state
            .diagnostics
            .lock()
            .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
        let report = logger.stop(&primary, &fallback)?;
        let st = logger.state();
        (report, st)
    };
    broadcast_diagnostics_state(&app, &next_state);
    Ok(report)
}

#[tauri::command]
#[specta::specta]
pub fn append_frontend_log(
    state: State<'_, AppState>,
    entries: Vec<DiagnosticLogEntryInput>,
) -> Result<(), AppError> {
    if entries.is_empty() {
        return Ok(());
    }
    let mut logger = state
        .diagnostics
        .lock()
        .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
    let _ = logger.append_batch(&entries);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn open_diagnostic_issue(state: State<'_, AppState>, issue_url: Option<String>) -> Result<(), AppError> {
    let url = if let Some(u) = issue_url.filter(|s| !s.trim().is_empty()) {
        u
    } else {
        let logger = state
            .diagnostics
            .lock()
            .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
        logger
            .last_report()
            .map(|r| r.issue_url)
            .ok_or_else(|| AppError::not_found("暂无可用的诊断日志报告，请先开启并关闭一次日志收集。"))?
    };
    open_external_url(&url)
}

#[tauri::command]
#[specta::specta]
pub fn reveal_diagnostic_log(state: State<'_, AppState>, file_path: Option<String>) -> Result<(), AppError> {
    let target = if let Some(p) = file_path.filter(|s| !s.trim().is_empty()) {
        p
    } else {
        let logger = state
            .diagnostics
            .lock()
            .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
        logger
            .last_report()
            .map(|r| r.file_path)
            .ok_or_else(|| AppError::not_found("暂无可定位的诊断日志文件。"))?
    };
    reveal_file_in_explorer(&target)
}

#[tauri::command]
#[specta::specta]
pub async fn export_diagnostic_log(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    source_path: Option<String>,
) -> Result<ExportDiagnosticLogResult, AppError> {
    let (src_path, default_name) = {
        let logger = state
            .diagnostics
            .lock()
            .map_err(|_| AppError::platform("日志收集器锁异常。"))?;
        if let Some(p) = source_path.filter(|s| !s.trim().is_empty()) {
            let name = Path::new(&p)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("DevMemo-diagnostic.log")
                .to_string();
            (p, name)
        } else if let Some(rep) = logger.last_report() {
            (rep.file_path, format!("DevMemo-{}", rep.file_name.trim_start_matches("devmemo-")))
        } else {
            return Ok(ExportDiagnosticLogResult {
                canceled: false,
                file_path: None,
                error: Some("暂无可导出的诊断日志报告，请先开启并关闭一次日志收集。".to_string()),
            });
        }
    };

    if !Path::new(&src_path).is_file() {
        return Ok(ExportDiagnosticLogResult {
            canceled: false,
            file_path: None,
            error: Some("源诊断日志文件不存在或已被移动。".to_string()),
        });
    }

    let dialog_app = app.clone();
    let dialog_win = window.clone();
    let saved_dest = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_title("导出独立诊断日志文件")
            .set_file_name(&default_name)
            .add_filter("日志文件", &["log", "txt"])
            .set_parent(&dialog_win)
            .blocking_save_file()
            .and_then(|fp| fp.into_path().ok())
    })
    .await
    .map_err(|e| AppError::platform(format!("保存文件对话框异常中断: {e}")))?;

    let Some(dest_path) = saved_dest else {
        return Ok(ExportDiagnosticLogResult {
            canceled: true,
            file_path: None,
            error: None,
        });
    };

    match fs::copy(&src_path, &dest_path) {
        Ok(_) => Ok(ExportDiagnosticLogResult {
            canceled: false,
            file_path: Some(dest_path.to_string_lossy().to_string()),
            error: None,
        }),
        Err(e) => Ok(ExportDiagnosticLogResult {
            canceled: false,
            file_path: None,
            error: Some(format!("导出诊断日志文件失败：{e}")),
        }),
    }
}
