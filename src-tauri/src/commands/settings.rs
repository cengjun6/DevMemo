use tauri::{AppHandle, State, Window};

use crate::core::models::{
    AppSettings, AppSettingsPatch, DataChangedEvent, DataChangedScope, UserProfile,
};
use crate::error::AppError;
use crate::platform::window_mgr::broadcast_data_changed;
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, AppError> {
    state.with_store(|store| store.get_settings())
}

#[tauri::command]
#[specta::specta]
pub fn update_settings(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    patch: AppSettingsPatch,
) -> Result<AppSettings, AppError> {
    let updated = state.with_store_mut(|store| store.update_settings(&patch))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Settings,
            project_id: None,
        },
    );
    Ok(updated)
}

#[tauri::command]
#[specta::specta]
pub fn get_user_profile(state: State<'_, AppState>) -> Result<UserProfile, AppError> {
    state.with_store(|store| store.get_user_profile())
}

#[tauri::command]
#[specta::specta]
pub fn update_user_profile(
    app: AppHandle,
    window: Window,
    state: State<'_, AppState>,
    display_name: String,
) -> Result<UserProfile, AppError> {
    let updated = state.with_store_mut(|store| store.update_user_profile(&display_name))?;
    broadcast_data_changed(
        &app,
        Some(window.label()),
        DataChangedEvent {
            scope: DataChangedScope::Profile,
            project_id: None,
        },
    );
    Ok(updated)
}
