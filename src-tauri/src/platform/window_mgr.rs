use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::core::models::{
    DataChangedEvent, OpenDetachedWindowResult, SwitchDetachedTargetPayload, WorkspaceTab,
    APP_WINDOW_TITLE,
};
use crate::error::AppError;
use crate::state::AppState;

pub const MAIN_WINDOW_LABEL: &str = "main";
pub const DETACHED_WINDOW_LABEL: &str = "detached";

pub fn broadcast_data_changed(
    app: &AppHandle,
    sender_label: Option<&str>,
    event: DataChangedEvent,
) {
    for label in [MAIN_WINDOW_LABEL, DETACHED_WINDOW_LABEL] {
        if sender_label == Some(label) {
            continue;
        }
        if app.get_webview_window(label).is_some() {
            let _ = app.emit_to(label, "sync:dataChanged", event.clone());
        }
    }
}

pub fn close_detached_window(app: &AppHandle, state: &AppState) {
    if let Some(win) = app.get_webview_window(DETACHED_WINDOW_LABEL) {
        let _ = win.close();
    }
    if let Ok(mut guard) = state.detached_project_id.lock() {
        *guard = None;
    }
}

pub fn close_detached_if_showing_project(app: &AppHandle, state: &AppState, project_id: &str) {
    let matches = state
        .detached_project_id
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .as_deref()
        == Some(project_id);
    if matches {
        close_detached_window(app, state);
    }
}

pub fn update_detached_title_if_showing_project(
    app: &AppHandle,
    state: &AppState,
    project_id: &str,
    project_title: &str,
) {
    let matches = state
        .detached_project_id
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .as_deref()
        == Some(project_id);
    if matches {
        if let Some(win) = app.get_webview_window(DETACHED_WINDOW_LABEL) {
            let title = format!("{APP_WINDOW_TITLE} - {project_title}");
            let _ = win.set_title(&title);
        }
    }
}

pub fn open_or_switch_detached_window(
    app: &AppHandle,
    state: &AppState,
    project_id: &str,
    tab: WorkspaceTab,
) -> Result<OpenDetachedWindowResult, AppError> {
    let project = state
        .with_store(|s| s.get_project(project_id))?
        .ok_or_else(|| AppError::not_found("目标项目不存在或已被删除。"))?;

    let target_title = format!("{APP_WINDOW_TITLE} - {}", project.title);

    if let Some(win) = app.get_webview_window(DETACHED_WINDOW_LABEL) {
        if let Ok(mut guard) = state.detached_project_id.lock() {
            *guard = Some(project_id.to_string());
        }
        let _ = win.set_title(&target_title);
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = app.emit_to(
            DETACHED_WINDOW_LABEL,
            "window:switchDetachedTarget",
            SwitchDetachedTargetPayload {
                project_id: project_id.to_string(),
                tab,
            },
        );
        return Ok(OpenDetachedWindowResult {
            opened: true,
            replaced: true,
        });
    }

    let encoded_id = utf8_percent_encode(project_id, NON_ALPHANUMERIC).to_string();
    let url_path = format!(
        "index.html?window=detached&projectId={encoded_id}&tab={}",
        tab.as_db()
    );

    let builder = WebviewWindowBuilder::new(
        app,
        DETACHED_WINDOW_LABEL,
        WebviewUrl::App(url_path.into()),
    )
    .data_directory(state.webview_data_dir.clone())
    .title(&target_title)
    .inner_size(760.0, 640.0)
    .min_inner_size(520.0, 440.0)
    .background_color(Color(0xEE, 0xF2, 0xF7, 0xFF))
    .resizable(true);

    builder
        .build()
        .map_err(|e| AppError::platform(format!("创建独立项目窗口失败: {e}")))?;

    if let Ok(mut guard) = state.detached_project_id.lock() {
        *guard = Some(project_id.to_string());
    }

    Ok(OpenDetachedWindowResult {
        opened: true,
        replaced: false,
    })
}

pub fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}
