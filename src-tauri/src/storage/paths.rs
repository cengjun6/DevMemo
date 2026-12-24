use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::core::models::{now_ms, StoragePathsInfo};
use crate::error::AppError;

pub const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";
pub const LEGACY_MIGRATION_MARKER: &str = ".legacy-migration-done";
pub const DISABLE_LEGACY_MIGRATION_ENV: &str = "DEVMEMO_DISABLE_LEGACY_MIGRATION";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyMigrationMarker {
    source_dir: String,
    migrated_at: i64,
    from_legacy: bool,
}

pub fn is_directory_writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe_name = format!(".devmemo-write-probe-{}-{}", std::process::id(), now_ms());
    let probe_path = dir.join(probe_name);
    match fs::write(&probe_path, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe_path);
            true
        }
        Err(_) => false,
    }
}

pub fn resolve_portable_storage_paths(
    is_packaged: bool,
    exec_path: &Path,
    dev_project_root: &Path,
    user_data_path: &Path,
) -> Result<StoragePathsInfo, AppError> {
    let primary_data_dir = if is_packaged {
        exec_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("data")
    } else {
        dev_project_root.join("data")
    };

    let (data_dir, used_fallback) = if is_directory_writable(&primary_data_dir) {
        (primary_data_dir, false)
    } else {
        let fallback = user_data_path.join("data");
        fs::create_dir_all(&fallback)
            .map_err(|e| AppError::storage(format!("无法创建回退数据目录 {}: {e}", fallback.display())))?;
        (fallback, true)
    };

    let attachments_dir = data_dir.join("attachments");
    fs::create_dir_all(&attachments_dir)
        .map_err(|e| AppError::storage(format!("无法创建附件目录 {}: {e}", attachments_dir.display())))?;

    let db_path = data_dir.join("devmemo.db");

    Ok(StoragePathsInfo {
        data_dir: data_dir.to_string_lossy().to_string(),
        db_path: db_path.to_string_lossy().to_string(),
        attachments_dir: attachments_dir.to_string_lossy().to_string(),
        is_packaged,
        used_fallback,
    })
}

/// Default Windows userData fallback directory: `%APPDATA%\DevMemo`
pub fn default_user_data_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        let trimmed = appdata.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join("DevMemo");
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let trimmed = profile.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed)
                .join("AppData")
                .join("Roaming")
                .join("DevMemo");
        }
    }
    std::env::temp_dir().join("DevMemo")
}

/// Resolve a writable WebView2 user data directory outside `%LOCALAPPDATA%` by default.
///
/// Placed as a sibling `.webview2` next to `data/` (never inside `data/`, so business data
/// remains pure and unaffected by browser caches). Falls back to `%TEMP%\DevMemo-WebView2`
/// if the sibling directory cannot be written. This avoids Windows security software
/// (e.g., Huorong / Defender Controlled Folder Access) blocking unsigned apps from writing
/// to `%LOCALAPPDATA%\com.devmemo.app` and aligns with DevMemo's portable-first layout.
pub fn resolve_webview_data_dir(paths: &StoragePathsInfo) -> PathBuf {
    let mut candidates = Vec::new();
    if let Some(parent) = Path::new(&paths.data_dir).parent() {
        candidates.push(parent.join(".webview2"));
    }
    let temp_fallback = std::env::temp_dir().join("DevMemo-WebView2");
    candidates.push(temp_fallback.clone());
    candidates.push(default_user_data_dir().join(".webview2"));

    for candidate in candidates {
        if is_directory_writable(&candidate) {
            return candidate;
        }
    }
    temp_fallback
}

/// Collect candidate legacy `v1.0.0-a` data directories in priority order.
pub fn collect_legacy_data_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    if let Ok(appdata) = std::env::var("APPDATA") {
        let base = PathBuf::from(appdata.trim());
        if !appdata.trim().is_empty() {
            // 1. Electron v1.0.0-a standard fallback (lowercase hyphenated `dev-memo`)
            candidates.push(base.join("dev-memo").join("data"));
            // 2. Uppercase fallback compatibility
            candidates.push(base.join("DevMemo").join("data"));
        }
    }

    // 3 & 4. Registry HKCU / HKLM Software\DevMemo\InstallDir -> \data
    #[cfg(windows)]
    {
        if let Some(dir) = read_registry_install_dir(true) {
            candidates.push(PathBuf::from(dir).join("data"));
        }
        if let Some(dir) = read_registry_install_dir(false) {
            candidates.push(PathBuf::from(dir).join("data"));
        }
    }

    candidates
}

#[cfg(windows)]
fn read_registry_install_dir(current_user: bool) -> Option<String> {
    use windows::core::w;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
        KEY_READ, REG_SZ,
    };

    let root = if current_user {
        HKEY_CURRENT_USER
    } else {
        HKEY_LOCAL_MACHINE
    };
    let mut hkey = HKEY::default();
    let open_res = unsafe {
        RegOpenKeyExW(
            root,
            w!("Software\\DevMemo"),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    if open_res.is_err() {
        return None;
    }

    let mut buf = vec![0u16; 1024];
    let mut buf_bytes = (buf.len() * std::mem::size_of::<u16>()) as u32;
    let mut value_type = REG_SZ;
    let query_res = unsafe {
        RegQueryValueExW(
            hkey,
            w!("InstallDir"),
            None,
            Some(&mut value_type),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut buf_bytes),
        )
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }
    if query_res.is_err() {
        return None;
    }
    let u16_len = (buf_bytes as usize) / std::mem::size_of::<u16>();
    let slice = &buf[..u16_len.min(buf.len())];
    let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    let text = String::from_utf16_lossy(&slice[..end]).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn is_valid_sqlite_file(path: &Path) -> bool {
    let Ok(mut f) = File::open(path) else {
        return false;
    };
    let mut header = [0u8; 16];
    if f.read_exact(&mut header).is_err() {
        return false;
    }
    &header == SQLITE_MAGIC
}

fn paths_equivalent(a: &Path, b: &Path) -> bool {
    let ca = fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let cb = fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    #[cfg(windows)]
    {
        ca.to_string_lossy().to_lowercase() == cb.to_string_lossy().to_lowercase()
    }
    #[cfg(not(windows))]
    {
        ca == cb
    }
}

pub fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), AppError> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            if let Some(parent) = dst_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

/// P0 Zero-data-loss copy-only migration from explicit candidate directories.
/// Returns `Ok(Some(source_dir))` when migration occurred, `Ok(None)` when skipped or no candidate found.
pub fn migrate_legacy_data_from_candidates(
    active_data_dir: &Path,
    candidates: &[PathBuf],
) -> Result<Option<PathBuf>, AppError> {
    fs::create_dir_all(active_data_dir)?;

    let target_db = active_data_dir.join("devmemo.db");
    if target_db.exists() {
        if let Ok(meta) = fs::metadata(&target_db) {
            if meta.len() > 0 {
                return Ok(None);
            }
        }
    }

    let marker_path = active_data_dir.join(LEGACY_MIGRATION_MARKER);
    if marker_path.exists() {
        return Ok(None);
    }

    let mut best_candidate: Option<(PathBuf, SystemTime)> = None;
    for raw_dir in candidates {
        if paths_equivalent(raw_dir, active_data_dir) {
            continue;
        }
        let candidate_db = raw_dir.join("devmemo.db");
        if !candidate_db.is_file() || !is_valid_sqlite_file(&candidate_db) {
            continue;
        }
        let mtime = fs::metadata(&candidate_db)
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        match &best_candidate {
            None => best_candidate = Some((raw_dir.clone(), mtime)),
            Some((_, best_mtime)) if mtime > *best_mtime => {
                best_candidate = Some((raw_dir.clone(), mtime));
            }
            _ => {}
        }
    }

    let Some((src_dir, _)) = best_candidate else {
        return Ok(None);
    };

    let src_db = src_dir.join("devmemo.db");
    let tmp_db = active_data_dir.join("devmemo.db.migrate.tmp");

    // Atomic copy-only migration: never modify or delete source directory
    let copy_result = (|| -> Result<(), AppError> {
        let mut src_file = File::open(&src_db)?;
        let mut tmp_file = File::create(&tmp_db)?;
        std::io::copy(&mut src_file, &mut tmp_file)?;
        tmp_file.sync_all()?;
        drop(tmp_file);
        fs::rename(&tmp_db, &target_db)?;

        let src_attachments = src_dir.join("attachments");
        if src_attachments.is_dir() {
            let dst_attachments = active_data_dir.join("attachments");
            copy_dir_recursive(&src_attachments, &dst_attachments)?;
        }

        let marker = LegacyMigrationMarker {
            source_dir: src_dir.to_string_lossy().to_string(),
            migrated_at: now_ms(),
            from_legacy: true,
        };
        let marker_bytes = serde_json::to_vec_pretty(&marker)?;
        let mut marker_file = File::create(&marker_path)?;
        marker_file.write_all(&marker_bytes)?;
        marker_file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = copy_result {
        if tmp_db.exists() {
            let _ = fs::remove_file(&tmp_db);
        }
        return Err(AppError::storage(format!(
            "从遗留数据目录 {} 迁移数据失败：{err}",
            src_dir.display()
        )));
    }

    Ok(Some(src_dir))
}

/// Runs legacy data migration when not explicitly disabled via `DEVMEMO_DISABLE_LEGACY_MIGRATION=1`.
pub fn migrate_legacy_data_if_needed(paths: &StoragePathsInfo) -> Result<Option<PathBuf>, AppError> {
    if std::env::var(DISABLE_LEGACY_MIGRATION_ENV).as_deref() == Ok("1") {
        return Ok(None);
    }
    if !paths.is_packaged && std::env::var("DEVMEMO_FORCE_LEGACY_MIGRATION").as_deref() != Ok("1") {
        return Ok(None);
    }
    let candidates = collect_legacy_data_candidates();
    migrate_legacy_data_from_candidates(Path::new(&paths.data_dir), &candidates)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::sqlite::SqliteStore;

    #[test]
    fn portable_path_uses_primary_when_writable() {
        let tmp = tempfile::tempdir().unwrap();
        let fake_exe = tmp.path().join("app").join("DevMemo.exe");
        fs::create_dir_all(fake_exe.parent().unwrap()).unwrap();
        let user_data = tmp.path().join("userdata");

        let info = resolve_portable_storage_paths(true, &fake_exe, tmp.path(), &user_data).unwrap();
        assert!(!info.used_fallback);
        assert!(info.is_packaged);
        assert_eq!(PathBuf::from(&info.data_dir), fake_exe.parent().unwrap().join("data"));
        assert!(Path::new(&info.attachments_dir).is_dir());
    }

    #[test]
    fn portable_path_falls_back_when_primary_is_file_not_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let app_dir = tmp.path().join("readonly_app");
        fs::create_dir_all(&app_dir).unwrap();
        // Place a regular file at `data` so mkdir/write probe fails deterministically
        fs::write(app_dir.join("data"), b"blocker").unwrap();
        let fake_exe = app_dir.join("DevMemo.exe");
        let user_data = tmp.path().join("appdata_devmemo");

        let info = resolve_portable_storage_paths(true, &fake_exe, tmp.path(), &user_data).unwrap();
        assert!(info.used_fallback);
        assert_eq!(PathBuf::from(&info.data_dir), user_data.join("data"));
        assert!(Path::new(&info.attachments_dir).is_dir());
    }

    #[test]
    fn legacy_migration_copy_only_preserves_source_and_is_idempotent() {
        let tmp = tempfile::tempdir().unwrap();
        let legacy_dir = tmp.path().join("dev-memo").join("data");
        let legacy_att_dir = legacy_dir.join("attachments").join("proj-1");
        fs::create_dir_all(&legacy_att_dir).unwrap();

        // Create a real SQLite DB in legacy dir
        let legacy_db = legacy_dir.join("devmemo.db");
        {
            let mut store = SqliteStore::open(&legacy_db).unwrap();
            store
                .create_project(&crate::core::models::CreateProjectInput {
                    title: "遗留项目".to_string(),
                    description: Some("来自 v1.0.0-a".to_string()),
                    mode: None,
                })
                .unwrap();
            store.checkpoint_and_close().unwrap();
        }
        let img_bytes = b"\x89PNG\r\n\x1a\ntestimg";
        fs::write(legacy_att_dir.join("img-1.png"), img_bytes).unwrap();
        let original_db_bytes = fs::read(&legacy_db).unwrap();

        let new_dir = tmp.path().join("DevMemo").join("data");
        let migrated = migrate_legacy_data_from_candidates(&new_dir, &[legacy_dir.clone()]).unwrap();
        assert_eq!(migrated.as_deref(), Some(legacy_dir.as_path()));

        // Verify target has DB + attachments + marker
        let new_db = new_dir.join("devmemo.db");
        assert!(new_db.is_file());
        assert_eq!(
            fs::read(new_dir.join("attachments").join("proj-1").join("img-1.png")).unwrap(),
            img_bytes
        );
        assert!(new_dir.join(LEGACY_MIGRATION_MARKER).is_file());

        // Verify source directory is 100% untouched (copy-only)
        assert_eq!(fs::read(&legacy_db).unwrap(), original_db_bytes);
        assert!(legacy_att_dir.join("img-1.png").is_file());

        // Verify migrated DB opens cleanly with the legacy project intact
        let opened = SqliteStore::open(&new_db).unwrap();
        let projects = opened.list_projects().unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].project.title, "遗留项目");
        opened.checkpoint_and_close().unwrap();

        // Verify idempotency: running again does not overwrite or re-migrate
        let second = migrate_legacy_data_from_candidates(&new_dir, &[legacy_dir]).unwrap();
        assert!(second.is_none());
    }

    #[test]
    fn legacy_migration_picks_newest_valid_candidate_and_ignores_invalid() {
        let tmp = tempfile::tempdir().unwrap();
        let bad_dir = tmp.path().join("bad").join("data");
        fs::create_dir_all(&bad_dir).unwrap();
        fs::write(bad_dir.join("devmemo.db"), b"not a sqlite file").unwrap();

        let old_dir = tmp.path().join("old").join("data");
        fs::create_dir_all(&old_dir).unwrap();
        {
            let s = SqliteStore::open(&old_dir.join("devmemo.db")).unwrap();
            s.checkpoint_and_close().unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(50));

        let new_src_dir = tmp.path().join("newest").join("data");
        fs::create_dir_all(&new_src_dir).unwrap();
        {
            let mut s = SqliteStore::open(&new_src_dir.join("devmemo.db")).unwrap();
            s.create_project(&crate::core::models::CreateProjectInput {
                title: "最新库".to_string(),
                description: None,
                mode: None,
            })
            .unwrap();
            s.checkpoint_and_close().unwrap();
        }

        let target = tmp.path().join("target").join("data");
        let picked =
            migrate_legacy_data_from_candidates(&target, &[bad_dir, old_dir, new_src_dir.clone()])
                .unwrap();
        assert_eq!(picked.as_deref(), Some(new_src_dir.as_path()));
    }

    #[test]
    fn webview_data_dir_is_sibling_of_data_dir_and_writable() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("app").join("DevMemo.exe");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        let paths =
            resolve_portable_storage_paths(true, &exe, tmp.path(), &tmp.path().join("roaming"))
                .unwrap();
        let wv2 = resolve_webview_data_dir(&paths);
        assert_eq!(wv2, tmp.path().join("app").join(".webview2"));
        assert!(!wv2.starts_with(Path::new(&paths.data_dir)));
        assert!(wv2.exists());
        assert!(is_directory_writable(&wv2));
    }
}
