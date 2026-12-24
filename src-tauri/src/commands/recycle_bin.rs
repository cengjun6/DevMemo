use tauri::{AppHandle, State, Window};

use crate::core::models::{
    DataChangedEvent, DataChangedScope, NoteParagraph, ProjectWithStats, RecycleBinSnapshot,
    TodoAttachment, TodoItem,
};
use crate::error::AppError;
use crate::platform::window_mgr::{broadcast_data_changed, close_detached_if_showing_project};
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub fn list_recycle_bin(state: State<'_, AppState>) -> Result<RecycleBinSnapshot, AppError> {
    state.with_store(|store| store.list_recycle_bin())
}

#[tauri::command]
#[specta::specta]
pub fn restore_project(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<ProjectWithStats, AppError> {
    let restored = state.with_store_mut(|store| store.restore_project(&id))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Projects,
            project_id: Some(restored.project.id.clone()),
        },
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: Some(restored.project.id.clone()),
        },
    );
    Ok(restored)
}

#[tauri::command]
#[specta::specta]
pub fn restore_todo(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<TodoItem, AppError> {
    let restored = state.with_store_mut(|store| store.restore_todo(&id))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(restored.project_id.clone()),
        },
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: Some(restored.project_id.clone()),
        },
    );
    Ok(restored)
}

#[tauri::command]
#[specta::specta]
pub fn restore_note_paragraph(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<NoteParagraph, AppError> {
    let restored = state.with_store_mut(|store| store.restore_note_paragraph(&id))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(restored.project_id.clone()),
        },
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: Some(restored.project_id.clone()),
        },
    );
    Ok(restored)
}

#[tauri::command]
#[specta::specta]
pub fn purge_project(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    let rel_paths = state.with_store_mut(|store| store.purge_project(&id))?;
    for rel in rel_paths {
        state.attachments.remove_physical_file(&rel);
    }
    close_detached_if_showing_project(&app, &state, &id);
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: Some(id),
        },
    );
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn purge_todo(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    let rel_paths = state.with_store_mut(|store| store.purge_todo(&id))?;
    for rel in rel_paths {
        state.attachments.remove_physical_file(&rel);
    }
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: None,
        },
    );
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn purge_note_paragraph(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    state.with_store_mut(|store| store.purge_note_paragraph(&id))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: None,
        },
    );
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn restore_attachment(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<TodoAttachment, AppError> {
    let restored = state.with_store_mut(|store| store.restore_attachment(&id))?;
    state.log_event(
        "INFO",
        "cmd:restore_attachment",
        &format!("restored id={}", restored.id),
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(restored.project_id.clone()),
        },
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: Some(restored.project_id.clone()),
        },
    );
    Ok(restored)
}

#[tauri::command]
#[specta::specta]
pub fn purge_attachment(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    let rel_path = state.with_store_mut(|store| store.purge_attachment(&id))?;
    if let Some(rel) = rel_path {
        state.attachments.remove_physical_file(&rel);
    }
    state.log_event("INFO", "cmd:purge_attachment", &format!("purged id={id}"));
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: None,
        },
    );
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn empty_recycle_bin(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let rel_paths = state.with_store_mut(|store| store.empty_recycle_bin())?;
    for rel in rel_paths {
        state.attachments.remove_physical_file(&rel);
    }
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: None,
        },
    );
    Ok(())
}
