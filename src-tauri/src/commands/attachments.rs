use std::path::PathBuf;

use tauri::{AppHandle, State, Window};
use tauri_plugin_dialog::DialogExt;

use crate::core::models::{
    ClipboardImageData, DataChangedEvent, DataChangedScope, SaveAttachmentBufferInput,
    TodoAttachment,
};
use crate::error::AppError;
use crate::platform::clipboard_win;
use crate::platform::window_mgr::broadcast_data_changed;
use crate::state::AppState;
use crate::storage::sqlite::CreateAttachmentRecordInput;

#[tauri::command]
#[specta::specta]
pub fn list_attachments_by_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<TodoAttachment>, AppError> {
    state.with_store(|store| store.list_attachments_by_project(&project_id))
}

#[tauri::command]
#[specta::specta]
pub async fn pick_and_save_images(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    project_id: String,
    todo_id: String,
) -> Result<Vec<TodoAttachment>, AppError> {
    let dialog_app = app.clone();
    let dialog_win = window.clone();
    let picked_paths: Vec<PathBuf> = tauri::async_runtime::spawn_blocking(move || {
        let selection = dialog_app
            .dialog()
            .file()
            .set_title("选择图片备注")
            .add_filter("图片文件", &["png", "jpg", "jpeg", "gif", "webp", "bmp"])
            .set_parent(&dialog_win)
            .blocking_pick_files();
        selection
            .unwrap_or_default()
            .into_iter()
            .filter_map(|fp| fp.into_path().ok())
            .collect()
    })
    .await
    .map_err(|e| AppError::platform(format!("文件选择任务异常中断: {e}")))?;

    if picked_paths.is_empty() {
        return Ok(Vec::new());
    }

    let mut saved_records = Vec::with_capacity(picked_paths.len());
    for file_path in picked_paths {
        let saved_file = state
            .attachments
            .copy_from_source_file(&project_id, &file_path)?;
        let record = state.with_store_mut(|store| {
            store.create_attachment(CreateAttachmentRecordInput {
                id: Some(saved_file.id.clone()),
                project_id: project_id.clone(),
                todo_id: todo_id.clone(),
                file_name: saved_file.file_name.clone(),
                relative_path: saved_file.relative_path.clone(),
                mime_type: saved_file.mime_type.clone(),
                file_size: saved_file.file_size,
            })
        })?;
        saved_records.push(record);
    }

    if !saved_records.is_empty() {
        broadcast_data_changed(
            &app,
            Some(window.label()),
            DataChangedEvent {
                scope: DataChangedScope::ProjectData,
                project_id: Some(project_id),
            },
        );
    }

    Ok(saved_records)
}

#[tauri::command]
#[specta::specta]
pub fn save_image_from_buffer(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: SaveAttachmentBufferInput,
) -> Result<TodoAttachment, AppError> {
    let saved_file = state.attachments.save_from_buffer(
        &input.project_id,
        &input.file_name,
        &input.mime_type,
        &input.data,
    )?;
    let created = state.with_store_mut(|store| {
        store.create_attachment(CreateAttachmentRecordInput {
            id: Some(saved_file.id.clone()),
            project_id: input.project_id.clone(),
            todo_id: input.todo_id.clone(),
            file_name: saved_file.file_name.clone(),
            relative_path: saved_file.relative_path.clone(),
            mime_type: saved_file.mime_type.clone(),
            file_size: saved_file.file_size,
        })
    })?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(input.project_id),
        },
    );
    Ok(created)
}

#[tauri::command]
#[specta::specta]
pub fn delete_attachment(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
    remove_file: Option<bool>,
) -> Result<(), AppError> {
    let deleted = state.with_store_mut(|store| store.delete_attachment(&id))?;
    if let Some(att) = deleted {
        if remove_file.unwrap_or(false) {
            state.attachments.remove_physical_file(&att.relative_path);
        }
        state.log_event(
            "INFO",
            "cmd:delete_attachment",
            &format!("soft_deleted id={} remove_file={}", att.id, remove_file.unwrap_or(false)),
        );
        broadcast_data_changed(
            &app,
            Some(window.label()),
            DataChangedEvent {
                scope: DataChangedScope::ProjectData,
                project_id: Some(att.project_id.clone()),
            },
        );
        broadcast_data_changed(
            &app,
            Some(window.label()),
            DataChangedEvent {
                scope: DataChangedScope::RecycleBin,
                project_id: Some(att.project_id),
            },
        );
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn read_clipboard_image() -> Result<Option<ClipboardImageData>, AppError> {
    clipboard_win::read_clipboard_image()
}

#[tauri::command]
#[specta::specta]
pub fn copy_image_to_clipboard(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<bool, AppError> {
    let abs_path = state
        .attachments
        .resolve_safe_attachment_path(&relative_path)?;
    clipboard_win::copy_image_to_clipboard(&abs_path)
}
