use tauri::{AppHandle, State, Window};

use crate::core::models::{
    CreateNoteParagraphInput, DataChangedEvent, DataChangedScope, NoteParagraph,
    SplitNoteParagraphInput, SplitNoteParagraphResult, UpdateNoteParagraphInput,
};
use crate::core::search::filter_and_sort_note_paragraphs;
use crate::error::AppError;
use crate::platform::window_mgr::broadcast_data_changed;
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub fn list_note_paragraphs_by_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<NoteParagraph>, AppError> {
    state.with_store(|store| store.list_note_paragraphs_by_project(&project_id))
}

#[tauri::command]
#[specta::specta]
pub fn search_project_notes(
    state: State<'_, AppState>,
    project_id: String,
    query: String,
    show_archived: bool,
) -> Result<Vec<NoteParagraph>, AppError> {
    state.with_store(|store| {
        let paragraphs = store.list_note_paragraphs_by_project(&project_id)?;
        Ok(filter_and_sort_note_paragraphs(
            &paragraphs,
            &query,
            show_archived,
        ))
    })
}

#[tauri::command]
#[specta::specta]
pub fn create_note_paragraph(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: CreateNoteParagraphInput,
) -> Result<NoteParagraph, AppError> {
    let created = state.with_store_mut(|store| store.create_note_paragraph(&input))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(created.project_id.clone()),
        },
    );
    Ok(created)
}

#[tauri::command]
#[specta::specta]
pub fn split_note_paragraph(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: SplitNoteParagraphInput,
) -> Result<SplitNoteParagraphResult, AppError> {
    let res = state.with_store_mut(|store| store.split_note_paragraph(&input))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(res.updated_paragraph.project_id.clone()),
        },
    );
    Ok(res)
}

#[tauri::command]
#[specta::specta]
pub fn update_note_paragraph(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: UpdateNoteParagraphInput,
) -> Result<NoteParagraph, AppError> {
    let updated = state.with_store_mut(|store| store.update_note_paragraph(&input))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(updated.project_id.clone()),
        },
    );
    Ok(updated)
}

#[tauri::command]
#[specta::specta]
pub fn set_note_paragraph_archived(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
    is_archived: bool,
) -> Result<NoteParagraph, AppError> {
    let updated = state.with_store_mut(|store| store.set_note_paragraph_archived(&id, is_archived))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(updated.project_id.clone()),
        },
    );
    Ok(updated)
}

#[tauri::command]
#[specta::specta]
pub fn delete_note_paragraph(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    let project_id = state.with_store(|store| store.get_note_project_id(&id))?;
    state.with_store_mut(|store| store.delete_note_paragraph(&id))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: project_id.clone(),
        },
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id,
        },
    );
    Ok(())
}
