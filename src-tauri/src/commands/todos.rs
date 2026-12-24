use tauri::{AppHandle, State, Window};

use crate::core::models::{
    CreateTodoInput, DataChangedEvent, DataChangedScope, DeleteTodoResult, GroupedTodoTree,
    TodoItem, TodoSearchResult, ToggleTodoCompleteInput, ToggleTodoCompleteResult,
    UpdateTodoContentInput,
};
use crate::core::search::search_todo_tree;
use crate::core::todo_tree::build_todo_tree;
use crate::error::AppError;
use crate::platform::window_mgr::broadcast_data_changed;
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub fn list_todos_by_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<TodoItem>, AppError> {
    state.with_store(|store| store.list_todos_by_project(&project_id))
}

#[tauri::command]
#[specta::specta]
pub fn get_project_todo_tree(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<GroupedTodoTree, AppError> {
    state.with_store(|store| {
        let items = store.list_todos_by_project(&project_id)?;
        let attachments = store.list_attachments_by_project(&project_id)?;
        let settings = store.get_settings()?;
        Ok(build_todo_tree(
            &items,
            &attachments,
            settings.todo_incomplete_sort,
            settings.todo_completed_sort,
        ))
    })
}

#[tauri::command]
#[specta::specta]
pub fn search_project_todos(
    state: State<'_, AppState>,
    project_id: String,
    query: String,
) -> Result<TodoSearchResult, AppError> {
    state.with_store(|store| {
        let items = store.list_todos_by_project(&project_id)?;
        let attachments = store.list_attachments_by_project(&project_id)?;
        Ok(search_todo_tree(&items, &attachments, &query))
    })
}

#[tauri::command]
#[specta::specta]
pub fn create_todo(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: CreateTodoInput,
) -> Result<TodoItem, AppError> {
    let created = state.with_store_mut(|store| store.create_todo(&input))?;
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
pub fn update_todo_content(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: UpdateTodoContentInput,
) -> Result<TodoItem, AppError> {
    let updated = state.with_store_mut(|store| store.update_todo_content(&input))?;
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
pub fn toggle_todo_complete(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: ToggleTodoCompleteInput,
) -> Result<ToggleTodoCompleteResult, AppError> {
    let res = state.with_store_mut(|store| store.toggle_todo_complete(&input))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::ProjectData,
            project_id: Some(res.updated_todo.project_id.clone()),
        },
    );
    Ok(res)
}

#[tauri::command]
#[specta::specta]
pub fn delete_todo(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<DeleteTodoResult, AppError> {
    let project_id = state.with_store(|store| store.get_todo_project_id(&id))?;
    let res = state.with_store_mut(|store| store.delete_todo(&id))?;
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
    Ok(res)
}
