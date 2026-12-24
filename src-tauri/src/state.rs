use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use crate::core::models::StoragePathsInfo;
use crate::error::AppError;
use crate::platform::diagnostics::DiagnosticLogger;
use crate::storage::attachments::AttachmentStore;
use crate::storage::sqlite::SqliteStore;

pub struct AppState {
    pub store: Mutex<Option<SqliteStore>>,
    pub attachments: AttachmentStore,
    pub paths: StoragePathsInfo,
    pub webview_data_dir: PathBuf,
    pub detached_project_id: Mutex<Option<String>>,
    pub diagnostics: Arc<Mutex<DiagnosticLogger>>,
    pub update_cancel_flag: Arc<AtomicBool>,
}

impl AppState {
    pub fn new(
        store: SqliteStore,
        attachments: AttachmentStore,
        paths: StoragePathsInfo,
        webview_data_dir: PathBuf,
    ) -> Self {
        Self {
            store: Mutex::new(Some(store)),
            attachments,
            paths,
            webview_data_dir,
            detached_project_id: Mutex::new(None),
            diagnostics: Arc::new(Mutex::new(DiagnosticLogger::new())),
            update_cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn log_event(&self, level: &str, source: &str, message: &str) {
        if let Ok(mut logger) = self.diagnostics.lock() {
            if logger.is_enabled() {
                logger.record(level, source, message, None);
            }
        }
    }

    pub fn with_store<R, F>(&self, f: F) -> Result<R, AppError>
    where
        F: FnOnce(&SqliteStore) -> Result<R, AppError>,
    {
        let guard = self
            .store
            .lock()
            .map_err(|_| AppError::storage("数据库锁已被损坏。"))?;
        let store = guard
            .as_ref()
            .ok_or_else(|| AppError::storage("数据库尚未初始化或正在切换中。"))?;
        f(store)
    }

    pub fn with_store_mut<R, F>(&self, f: F) -> Result<R, AppError>
    where
        F: FnOnce(&mut SqliteStore) -> Result<R, AppError>,
    {
        let mut guard = self
            .store
            .lock()
            .map_err(|_| AppError::storage("数据库锁已被损坏。"))?;
        let store = guard
            .as_mut()
            .ok_or_else(|| AppError::storage("数据库尚未初始化或正在切换中。"))?;
        f(store)
    }

    pub fn checkpoint_and_close_store(&self) {
        if let Ok(mut guard) = self.store.lock() {
            if let Some(store) = guard.take() {
                let _ = store.checkpoint_and_close();
            }
        }
    }
}
