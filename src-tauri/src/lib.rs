pub mod commands;
pub mod core;
pub mod error;
pub mod platform;
pub mod state;
pub mod storage;

use std::path::{Path, PathBuf};

use specta_typescript::{BigIntExportBehavior, Typescript};
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_specta::{collect_commands, Builder as SpectaBuilder};

use crate::commands::{
    attachments, backup, diagnostics, notes, projects, recycle_bin, settings, system, todos,
};
use crate::platform::media_protocol::handle_media_request;
use crate::platform::window_mgr::{
    close_detached_window, focus_main_window, DETACHED_WINDOW_LABEL, MAIN_WINDOW_LABEL,
};
use crate::state::AppState;
use crate::storage::attachments::AttachmentStore;
use crate::storage::paths::{
    default_user_data_dir, migrate_legacy_data_if_needed, resolve_portable_storage_paths,
    resolve_webview_data_dir,
};
use crate::storage::sqlite::SqliteStore;

pub fn build_specta_builder() -> SpectaBuilder<tauri::Wry> {
    SpectaBuilder::<tauri::Wry>::new().commands(collect_commands![
        // projects (7)
        projects::list_projects,
        projects::get_project,
        projects::create_project,
        projects::update_project,
        projects::reorder_projects,
        projects::delete_project,
        projects::update_project_last_tab,
        // todos (7)
        todos::list_todos_by_project,
        todos::get_project_todo_tree,
        todos::search_project_todos,
        todos::create_todo,
        todos::update_todo_content,
        todos::toggle_todo_complete,
        todos::delete_todo,
        // notes (7)
        notes::list_note_paragraphs_by_project,
        notes::search_project_notes,
        notes::create_note_paragraph,
        notes::split_note_paragraph,
        notes::update_note_paragraph,
        notes::set_note_paragraph_archived,
        notes::delete_note_paragraph,
        // attachments (6)
        attachments::list_attachments_by_project,
        attachments::pick_and_save_images,
        attachments::save_image_from_buffer,
        attachments::delete_attachment,
        attachments::read_clipboard_image,
        attachments::copy_image_to_clipboard,
        // recycle_bin (10)
        recycle_bin::list_recycle_bin,
        recycle_bin::restore_project,
        recycle_bin::restore_todo,
        recycle_bin::restore_note_paragraph,
        recycle_bin::restore_attachment,
        recycle_bin::purge_project,
        recycle_bin::purge_todo,
        recycle_bin::purge_note_paragraph,
        recycle_bin::purge_attachment,
        recycle_bin::empty_recycle_bin,
        // settings (4)
        settings::get_settings,
        settings::update_settings,
        settings::get_user_profile,
        settings::update_user_profile,
        // backup (2)
        backup::export_all_data,
        backup::import_all_data,
        // system (7)
        system::open_detached_window,
        system::get_storage_paths,
        system::check_for_updates,
        system::download_update,
        system::cancel_update_download,
        system::install_downloaded_update,
        system::open_external_url,
        // diagnostics (7)
        diagnostics::get_log_collection_state,
        diagnostics::start_log_collection,
        diagnostics::stop_log_collection,
        diagnostics::append_frontend_log,
        diagnostics::open_diagnostic_issue,
        diagnostics::reveal_diagnostic_log,
        diagnostics::export_diagnostic_log,
    ])
}

pub fn export_bindings_to_default_path(builder: &SpectaBuilder<tauri::Wry>) -> Result<(), String> {
    let out_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/platform/tauri/bindings.ts");
    if let Some(parent) = out_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    builder
        .export(
            Typescript::default()
                .header("// @ts-nocheck\n")
                .bigint(BigIntExportBehavior::Number),
            &out_path,
        )
        .map_err(|e| format!("Failed to export TypeScript bindings: {e}"))
}

fn initialize_app_state() -> Result<AppState, String> {
    let is_packaged = !cfg!(debug_assertions);
    let exec_path = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("DevMemo.exe"));
    let dev_project_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let user_data_dir = default_user_data_dir();

    let paths = resolve_portable_storage_paths(
        is_packaged,
        &exec_path,
        &dev_project_root,
        &user_data_dir,
    )
    .map_err(|e| e.to_string())?;

    // P0: One-time copy-only migration from v1.0.0-a legacy data locations
    if let Err(err) = migrate_legacy_data_if_needed(&paths) {
        eprintln!("[DevMemo] Legacy data migration warning: {err}");
    }

    let store = SqliteStore::open(&paths.db_path).map_err(|e| e.to_string())?;
    let attachments = AttachmentStore::new(&paths.data_dir).map_err(|e| e.to_string())?;
    let webview_data_dir = resolve_webview_data_dir(&paths);
    Ok(AppState::new(store, attachments, paths, webview_data_dir))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let specta_builder = build_specta_builder();

    #[cfg(debug_assertions)]
    {
        if let Err(err) = export_bindings_to_default_path(&specta_builder) {
            eprintln!("[DevMemo] {err}");
        }
    }

    let app_state = match initialize_app_state() {
        Ok(s) => s,
        Err(err) => {
            eprintln!("[DevMemo] Fatal startup error: {err}");
            panic!("DevMemo startup failed: {err}");
        }
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(app_state)
        .register_uri_scheme_protocol("devmemo-media", |ctx, request| {
            let state = ctx.app_handle().state::<AppState>();
            handle_media_request(&state.attachments, &request)
        })
        .setup(|app| {
            let webview_data_dir = app.state::<AppState>().webview_data_dir.clone();
            let main_config = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or_else(|| std::io::Error::other("missing main window configuration"))?;
            tauri::WebviewWindowBuilder::from_config(app.handle(), &main_config)?
                .data_directory(webview_data_dir)
                .build()?;
            Ok(())
        })
        .invoke_handler(specta_builder.invoke_handler())
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                let app = window.app_handle();
                let state = app.state::<AppState>();
                match window.label() {
                    MAIN_WINDOW_LABEL => {
                        close_detached_window(app, &state);
                    }
                    DETACHED_WINDOW_LABEL => {
                        if let Ok(mut guard) = state.detached_project_id.lock() {
                            *guard = None;
                        }
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building DevMemo Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            state.checkpoint_and_close_store();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_ts_bindings() {
        let builder = build_specta_builder();
        export_bindings_to_default_path(&builder).expect("export bindings.ts");

        let out_path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/platform/tauri/bindings.ts");
        let content = std::fs::read_to_string(&out_path).expect("read bindings.ts");
        assert!(
            !content.contains("bigint"),
            "bindings.ts must not contain bigint type"
        );
        // Verify key commands across all 8 modules are present
        for cmd_name in [
            "listProjects",
            "getProject",
            "createProject",
            "updateProject",
            "reorderProjects",
            "deleteProject",
            "updateProjectLastTab",
            "listTodosByProject",
            "getProjectTodoTree",
            "searchProjectTodos",
            "createTodo",
            "updateTodoContent",
            "toggleTodoComplete",
            "deleteTodo",
            "listNoteParagraphsByProject",
            "searchProjectNotes",
            "createNoteParagraph",
            "splitNoteParagraph",
            "updateNoteParagraph",
            "setNoteParagraphArchived",
            "deleteNoteParagraph",
            "listAttachmentsByProject",
            "pickAndSaveImages",
            "saveImageFromBuffer",
            "deleteAttachment",
            "readClipboardImage",
            "copyImageToClipboard",
            "listRecycleBin",
            "restoreProject",
            "restoreTodo",
            "restoreNoteParagraph",
            "restoreAttachment",
            "purgeProject",
            "purgeTodo",
            "purgeNoteParagraph",
            "purgeAttachment",
            "emptyRecycleBin",
            "getSettings",
            "updateSettings",
            "getUserProfile",
            "updateUserProfile",
            "exportAllData",
            "importAllData",
            "openDetachedWindow",
            "getStoragePaths",
            "checkForUpdates",
            "downloadUpdate",
            "cancelUpdateDownload",
            "installDownloadedUpdate",
            "openExternalUrl",
            "getLogCollectionState",
            "startLogCollection",
            "stopLogCollection",
            "appendFrontendLog",
            "openDiagnosticIssue",
            "revealDiagnosticLog",
            "exportDiagnosticLog",
        ] {
            assert!(
                content.contains(&format!("async {cmd_name}(")),
                "bindings.ts missing command: {cmd_name}"
            );
        }
    }
}
