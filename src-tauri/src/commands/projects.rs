use tauri::{AppHandle, State, Window};

use crate::core::models::{
    CreateProjectInput, DataChangedEvent, DataChangedScope, Project, ProjectSortBy,
    ProjectWithStats, SortOrder, UpdateProjectInput, WorkspaceTab,
};
use crate::core::project_sort::sort_projects_by;
use crate::error::AppError;
use crate::platform::window_mgr::{
    broadcast_data_changed, close_detached_if_showing_project,
    update_detached_title_if_showing_project,
};
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub fn list_projects(state: State<'_, AppState>) -> Result<Vec<ProjectWithStats>, AppError> {
    state.with_store(|store| {
        let mut projects = store.list_projects()?;
        let settings = store.get_settings()?;
        sort_projects_by(
            &mut projects,
            settings.project_sort_by,
            settings.project_sort_order,
            |p| &p.project,
        );
        Ok(projects)
    })
}

#[tauri::command]
#[specta::specta]
pub fn get_project(state: State<'_, AppState>, id: String) -> Result<Option<Project>, AppError> {
    state.with_store(|store| store.get_project(&id))
}

#[tauri::command]
#[specta::specta]
pub fn create_project(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: CreateProjectInput,
) -> Result<ProjectWithStats, AppError> {
    let t0 = std::time::Instant::now();
    let created = match state.with_store_mut(|store| store.create_project(&input)) {
        Ok(c) => {
            state.log_event("INFO", "cmd:create_project", &format!("ok ({}ms)", t0.elapsed().as_millis()));
            c
        }
        Err(e) => {
            state.log_event("ERROR", "cmd:create_project", &format!("failed: {e} ({}ms)", t0.elapsed().as_millis()));
            return Err(e);
        }
    };
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Projects,
            project_id: Some(created.project.id.clone()),
        },
    );
    Ok(created)
}

#[tauri::command]
#[specta::specta]
pub fn update_project(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    input: UpdateProjectInput,
) -> Result<ProjectWithStats, AppError> {
    let updated = state.with_store_mut(|store| store.update_project(&input))?;
    update_detached_title_if_showing_project(&app, &state, &updated.project.id, &updated.project.title);
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Projects,
            project_id: Some(updated.project.id.clone()),
        },
    );
    Ok(updated)
}

#[tauri::command]
#[specta::specta]
pub fn reorder_projects(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<Vec<ProjectWithStats>, AppError> {
    let t0 = std::time::Instant::now();
    let mut reordered = state.with_store_mut(|store| store.reorder_projects(&ordered_ids))?;
    state.log_event(
        "INFO",
        "cmd:reorder_projects",
        &format!("count={} ({}ms)", ordered_ids.len(), t0.elapsed().as_millis()),
    );
    sort_projects_by(&mut reordered, ProjectSortBy::Manual, SortOrder::Asc, |p| {
        &p.project
    });
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Projects,
            project_id: None,
        },
    );
    Ok(reordered)
}

#[tauri::command]
#[specta::specta]
pub fn delete_project(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), AppError> {
    let t0 = std::time::Instant::now();
    state.with_store_mut(|store| store.delete_project(&id))?;
    state.log_event("INFO", "cmd:delete_project", &format!("ok ({}ms)", t0.elapsed().as_millis()));
    close_detached_if_showing_project(&app, &state, &id);
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::RecycleBin,
            project_id: Some(id.clone()),
        },
    );
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Projects,
            project_id: Some(id),
        },
    );
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn update_project_last_tab(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    id: String,
    tab: WorkspaceTab,
) -> Result<(), AppError> {
    state.with_store_mut(|store| store.update_project_last_tab(&id, tab))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Projects,
            project_id: Some(id),
        },
    );
    Ok(())
}
