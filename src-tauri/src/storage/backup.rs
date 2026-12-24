use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::core::models::{
    now_ms, DataBackupResult, DataImportResult, APP_VERSION, CURRENT_DB_SCHEMA_VERSION,
};
use crate::core::version::check_data_compatibility;
use crate::error::AppError;
use crate::storage::paths::{copy_dir_recursive, SQLITE_MAGIC};
use crate::storage::sqlite::{
    assert_compatible_schema_on_conn, verify_integrity_check_on_conn,
    verify_required_tables_on_conn, SqliteStore,
};

pub const BACKUP_FORMAT: &str = "devmemo-full-backup";
pub const BACKUP_SCHEMA_VERSION: i32 = CURRENT_DB_SCHEMA_VERSION;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub format: String,
    pub schema_version: i32,
    pub app_version: String,
    pub exported_at: i64,
    pub project_count: i32,
    pub attachment_count: i32,
    pub db_sha256: String,
}

#[derive(Debug)]
pub struct InspectedBackupArchive {
    pub manifest: BackupManifest,
    pub db_bytes: Vec<u8>,
    pub attachment_entries: Vec<(String, Vec<u8>)>,
}

pub fn format_backup_timestamp() -> String {
    Local::now().format("%Y%m%d-%H%M%S").to_string()
}

pub fn sha256_hex_lower(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

pub fn validate_zip_entry_path(raw_name: &str) -> Result<String, AppError> {
    if raw_name.is_empty() {
        return Err(AppError::backup("备份包内存在空路径条目。"));
    }
    if raw_name.contains('\0') {
        return Err(AppError::backup(format!(
            "备份包内存在非法路径字符: {raw_name}"
        )));
    }
    let normalized = raw_name.replace('\\', "/");
    let bytes = normalized.as_bytes();
    if normalized.starts_with('/')
        || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
    {
        return Err(AppError::backup(format!(
            "备份包内存在不安全的绝对路径: {raw_name}"
        )));
    }

    let mut clean_segments = Vec::new();
    for seg in normalized.split('/') {
        if seg == ".." {
            return Err(AppError::backup(format!(
                "备份包内存在路径穿越风险 (..): {raw_name}"
            )));
        }
        if !seg.is_empty() && seg != "." {
            clean_segments.push(seg);
        }
    }

    if clean_segments.is_empty() {
        return Err(AppError::backup(format!(
            "备份包内存在非法条目路径: {raw_name}"
        )));
    }
    Ok(clean_segments.join("/"))
}

fn collect_attachment_files_recursive(
    base_attachments_dir: &Path,
    current_dir: &Path,
    out: &mut Vec<(String, PathBuf)>,
) -> Result<(), AppError> {
    if !current_dir.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(current_dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let path = entry.path();
        if file_type.is_dir() {
            collect_attachment_files_recursive(base_attachments_dir, &path, out)?;
        } else if file_type.is_file() {
            let rel = path
                .strip_prefix(base_attachments_dir)
                .map_err(|_| AppError::backup("无法计算附件相对路径。"))?;
            let rel_str = format!(
                "attachments/{}",
                rel.to_string_lossy().replace('\\', "/")
            );
            out.push((rel_str, path));
        }
    }
    Ok(())
}

fn unique_timestamp_dir(base_dir: &Path, prefix: &str) -> PathBuf {
    let ts = format_backup_timestamp();
    let candidate = base_dir.join(format!("{prefix}{ts}"));
    if !candidate.exists() {
        return candidate;
    }
    let mut seq = 1u32;
    loop {
        let next = base_dir.join(format!("{prefix}{ts}-{seq}"));
        if !next.exists() {
            return next;
        }
        seq += 1;
    }
}

fn write_file_atomically(dest: &Path, data: &[u8]) -> Result<(), AppError> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp_name = format!(
        "{}.tmp.{}.{}",
        dest.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file"),
        std::process::id(),
        now_ms()
    );
    let tmp_path = dest.parent().unwrap_or_else(|| Path::new(".")).join(tmp_name);
    {
        let mut f = File::create(&tmp_path)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    if let Err(_) = fs::rename(&tmp_path, dest) {
        // Windows fallback if destination briefly resists rename overwrite
        let copy_res = fs::copy(&tmp_path, dest);
        let _ = fs::remove_file(&tmp_path);
        copy_res?;
    }
    Ok(())
}

fn remove_wal_sidecars(db_path: &Path) {
    let base = db_path.to_string_lossy();
    for suffix in ["-wal", "-shm"] {
        let sidecar = PathBuf::from(format!("{base}{suffix}"));
        if sidecar.exists() {
            let _ = fs::remove_file(sidecar);
        }
    }
}

pub fn export_archive_to_path(
    store: &SqliteStore,
    data_dir: &Path,
    output_path: &Path,
) -> Result<DataBackupResult, AppError> {
    let tmp_snapshot = std::env::temp_dir().join(format!(
        "devmemo-export-snap-{}-{}.db",
        std::process::id(),
        now_ms()
    ));
    let _ = fs::remove_file(&tmp_snapshot);

    let export_res = (|| -> Result<DataBackupResult, AppError> {
        store.export_snapshot_to_file(&tmp_snapshot)?;
        let db_bytes = fs::read(&tmp_snapshot)?;
        let db_sha256 = sha256_hex_lower(&db_bytes);
        let project_count = store.list_projects()?.len() as i32;

        let attachments_dir = data_dir.join("attachments");
        let mut attachment_files = Vec::new();
        collect_attachment_files_recursive(&attachments_dir, &attachments_dir, &mut attachment_files)?;
        attachment_files.sort_by(|a, b| a.0.cmp(&b.0));

        let now = now_ms();
        let manifest = BackupManifest {
            format: BACKUP_FORMAT.to_string(),
            schema_version: BACKUP_SCHEMA_VERSION,
            app_version: APP_VERSION.to_string(),
            exported_at: now,
            project_count,
            attachment_count: attachment_files.len() as i32,
            db_sha256,
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;

        if let Some(parent) = output_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp_zip_path = output_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(format!(
                "{}.tmp.{}.{}",
                output_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("backup.zip"),
                std::process::id(),
                now
            ));

        let write_zip_res = (|| -> Result<(), AppError> {
            let file = File::create(&tmp_zip_path)?;
            let mut zip = ZipWriter::new(file);
            let options = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated)
                .compression_level(Some(6));

            zip.start_file("manifest.json", options)?;
            zip.write_all(&manifest_bytes)?;

            zip.start_file("devmemo.db", options)?;
            zip.write_all(&db_bytes)?;

            for (rel_path, abs_path) in &attachment_files {
                let safe_name = validate_zip_entry_path(rel_path)?;
                let bytes = fs::read(abs_path)?;
                zip.start_file(safe_name, options)?;
                zip.write_all(&bytes)?;
            }

            let inner = zip.finish()?;
            inner.sync_all()?;
            Ok(())
        })();

        if let Err(err) = write_zip_res {
            let _ = fs::remove_file(&tmp_zip_path);
            return Err(err);
        }

        if let Err(_) = fs::rename(&tmp_zip_path, output_path) {
            let copy_res = fs::copy(&tmp_zip_path, output_path);
            let _ = fs::remove_file(&tmp_zip_path);
            copy_res?;
        }

        Ok(DataBackupResult {
            canceled: false,
            file_path: Some(output_path.to_string_lossy().to_string()),
            project_count: Some(project_count),
            attachment_count: Some(attachment_files.len() as i32),
            error: None,
        })
    })();

    let _ = fs::remove_file(&tmp_snapshot);
    export_res
}

pub fn inspect_backup_archive(
    zip_path: &Path,
    data_dir: &Path,
) -> Result<InspectedBackupArchive, AppError> {
    if !zip_path.is_file() {
        return Err(AppError::backup("所选备份包文件不存在。"));
    }

    let file = File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| AppError::backup(format!("无法解析 ZIP 备份包: {e}")))?;

    let mut manifest_bytes: Option<Vec<u8>> = None;
    let mut db_bytes: Option<Vec<u8>> = None;
    let mut attachment_entries: Vec<(String, Vec<u8>)> = Vec::new();

    let attachments_dir_abs = data_dir.join("attachments");

    for idx in 0..archive.len() {
        let mut entry = archive.by_index(idx)?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry.name().to_string();
        let safe_name = validate_zip_entry_path(&raw_name)?;

        let mut buf = Vec::new();
        entry.read_to_end(&mut buf)?;

        if safe_name == "manifest.json" {
            manifest_bytes = Some(buf);
        } else if safe_name == "devmemo.db" {
            db_bytes = Some(buf);
        } else if safe_name.starts_with("attachments/") {
            // Double-check resolved destination stays strictly inside attachments_dir
            let resolved = data_dir.join(&safe_name);
            if !resolved.starts_with(&attachments_dir_abs) {
                return Err(AppError::backup(format!(
                    "备份包附件路径越界: {raw_name}"
                )));
            }
            attachment_entries.push((safe_name, buf));
        }
    }

    let manifest_buf =
        manifest_bytes.ok_or_else(|| AppError::backup("备份包缺少 manifest.json 清单文件。"))?;
    let manifest: BackupManifest = serde_json::from_slice(&manifest_buf)
        .map_err(|_| AppError::backup("备份包 manifest.json 不是合法的 JSON。"))?;

    if manifest.format != BACKUP_FORMAT {
        return Err(AppError::backup(
            "备份包格式不匹配，不是有效的 DevMemo 全量备份包。",
        ));
    }

    let compat = check_data_compatibility(
        manifest.schema_version,
        Some(&manifest.app_version),
        BACKUP_SCHEMA_VERSION,
        APP_VERSION,
    );
    if !compat.compatible {
        let label = if manifest.app_version.trim().is_empty() {
            format!("schema v{}", manifest.schema_version)
        } else {
            manifest.app_version.trim().to_string()
        };
        return Err(AppError::incompatible_version(format!(
            "该备份包由更高版本（{label}）导出。旧版不兼容新版，请先将 DevMemo 升级至对应或更高版本后再导入。"
        )));
    }

    let db_bytes =
        db_bytes.ok_or_else(|| AppError::backup("备份包缺少有效的 devmemo.db 数据库文件。"))?;
    if db_bytes.len() < 16 || &db_bytes[..16] != SQLITE_MAGIC {
        return Err(AppError::backup(
            "备份包内的 devmemo.db 不是合法的 SQLite 数据库文件。",
        ));
    }

    if !manifest.db_sha256.trim().is_empty() {
        let actual_sha = sha256_hex_lower(&db_bytes);
        if actual_sha != manifest.db_sha256.trim().to_ascii_lowercase() {
            return Err(AppError::backup(
                "备份包数据库 SHA-256 校验失败，文件可能已损坏。",
            ));
        }
    }

    // Read-only sandbox integrity check + required tables + inner schema version guard
    let probe_path = std::env::temp_dir().join(format!(
        "devmemo-import-probe-{}-{}.db",
        std::process::id(),
        now_ms()
    ));
    let _ = fs::remove_file(&probe_path);
    fs::write(&probe_path, &db_bytes)?;

    let probe_res = (|| -> Result<(), AppError> {
        let conn = SqliteStore::open_read_only_probe(&probe_path)?;
        verify_integrity_check_on_conn(&conn)?;
        verify_required_tables_on_conn(&conn)?;
        assert_compatible_schema_on_conn(&conn)?;
        Ok(())
    })();

    let _ = fs::remove_file(&probe_path);
    probe_res?;

    Ok(InspectedBackupArchive {
        manifest,
        db_bytes,
        attachment_entries,
    })
}

/// Atomically replaces the live database and attachments with a verified backup archive.
/// Takes a `VACUUM INTO` safety snapshot first and rolls back automatically on any failure.
///
/// The `store_slot` must hold `Some(SqliteStore)` on entry and is guaranteed to hold a usable
/// `Some(SqliteStore)` on exit (either the newly imported DB or the rolled-back original DB).
pub fn import_archive_from_inspected(
    store_slot: &mut Option<SqliteStore>,
    data_dir: &Path,
    db_path: &Path,
    zip_path: &Path,
    inspected: &InspectedBackupArchive,
) -> Result<DataImportResult, AppError> {
    let resolved_data_dir = fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_path_buf());
    let attachments_dir = resolved_data_dir.join("attachments");
    let pre_import_backup_dir = unique_timestamp_dir(&resolved_data_dir, "_pre_import_backup_");
    let staging_attachments_dir = unique_timestamp_dir(&resolved_data_dir, "_attachments_staging_");
    let old_attachments_dir = unique_timestamp_dir(&resolved_data_dir, "_attachments_old_");

    // Step 1: Safety snapshot via VACUUM INTO + copy existing attachments
    fs::create_dir_all(&pre_import_backup_dir)?;
    let backup_db_path = pre_import_backup_dir.join("devmemo.db");
    if let Some(live_store) = store_slot.as_ref() {
        live_store.export_snapshot_to_file(&backup_db_path)?;
    } else if db_path.is_file() {
        fs::copy(db_path, &backup_db_path)?;
    }
    if attachments_dir.is_dir() {
        copy_dir_recursive(&attachments_dir, &pre_import_backup_dir.join("attachments"))?;
    }

    // Step 2: Stage new attachments into temp directory
    let stage_res = (|| -> Result<(), AppError> {
        fs::create_dir_all(&staging_attachments_dir)?;
        for (rel_path, data) in &inspected.attachment_entries {
            let sub_rel = rel_path.strip_prefix("attachments/").unwrap_or(rel_path);
            let dest_abs = staging_attachments_dir.join(sub_rel);
            if !dest_abs.starts_with(&staging_attachments_dir) {
                return Err(AppError::backup(format!("附件解压路径越界: {rel_path}")));
            }
            if let Some(parent) = dest_abs.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&dest_abs, data)?;
        }
        Ok(())
    })();

    if let Err(err) = stage_res {
        let _ = fs::remove_dir_all(&staging_attachments_dir);
        return Err(err);
    }

    // Step 3: Checkpoint & close live store, remove stale WAL sidecars
    if let Some(live) = store_slot.take() {
        let _ = live.checkpoint_and_close();
    }
    remove_wal_sidecars(db_path);

    // Step 4 & 5: Replace DB + swap attachments + reopen DB (with full automatic rollback on error)
    let mut moved_old = false;
    let swap_and_open_res = (|| -> Result<SqliteStore, AppError> {
        write_file_atomically(db_path, &inspected.db_bytes)?;

        if attachments_dir.exists() {
            fs::rename(&attachments_dir, &old_attachments_dir)?;
            moved_old = true;
        }
        if let Err(err) = fs::rename(&staging_attachments_dir, &attachments_dir) {
            copy_dir_recursive(&staging_attachments_dir, &attachments_dir)?;
            let _ = fs::remove_dir_all(&staging_attachments_dir);
            let _ = err;
        }

        SqliteStore::open(db_path)
    })();

    match swap_and_open_res {
        Ok(new_store) => {
            *store_slot = Some(new_store);
            // Step 7: Cleanup old attachments (keep pre_import_backup_dir!)
            if moved_old && old_attachments_dir.exists() {
                let _ = fs::remove_dir_all(&old_attachments_dir);
            }
            if staging_attachments_dir.exists() {
                let _ = fs::remove_dir_all(&staging_attachments_dir);
            }
            Ok(DataImportResult {
                canceled: false,
                file_path: Some(zip_path.to_string_lossy().to_string()),
                project_count: Some(inspected.manifest.project_count),
                attachment_count: Some(inspected.attachment_entries.len() as i32),
                pre_import_backup_dir: Some(
                    pre_import_backup_dir.to_string_lossy().to_string(),
                ),
                error: None,
            })
        }
        Err(err) => {
            // Step 6: Rollback DB and attachments, reopen original DB
            remove_wal_sidecars(db_path);
            if backup_db_path.is_file() {
                let _ = fs::copy(&backup_db_path, db_path);
            }
            if moved_old && old_attachments_dir.exists() {
                if attachments_dir.exists() {
                    let _ = fs::remove_dir_all(&attachments_dir);
                }
                let _ = fs::rename(&old_attachments_dir, &attachments_dir);
            } else if pre_import_backup_dir.join("attachments").is_dir() {
                if attachments_dir.exists() {
                    let _ = fs::remove_dir_all(&attachments_dir);
                }
                let _ = copy_dir_recursive(
                    &pre_import_backup_dir.join("attachments"),
                    &attachments_dir,
                );
            }
            if staging_attachments_dir.exists() {
                let _ = fs::remove_dir_all(&staging_attachments_dir);
            }
            if let Ok(restored) = SqliteStore::open(db_path) {
                *store_slot = Some(restored);
            }
            Err(AppError::backup(format!(
                "导入失败并已自动回滚至导入前快照：{err}"
            )))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::CreateProjectInput;
    use crate::storage::sqlite::CreateAttachmentRecordInput;

    #[test]
    fn wal_export_and_import_round_trip() {
        let tmp = tempfile::tempdir().unwrap();
        let src_dir = tmp.path().join("src");
        let src_db = src_dir.join("devmemo.db");
        let att_file = src_dir.join("attachments").join("p1").join("a.png");
        fs::create_dir_all(att_file.parent().unwrap()).unwrap();
        fs::write(&att_file, b"png-bytes-123").unwrap();

        let mut store = SqliteStore::open(&src_db).unwrap();
        let p = store
            .create_project(&CreateProjectInput {
                title: "备份项目".to_string(),
                description: Some("描述".to_string()),
                mode: None,
            })
            .unwrap();
        let todo = store
            .create_todo(&crate::core::models::CreateTodoInput {
                project_id: p.project.id.clone(),
                parent_id: None,
                content: "任务".to_string(),
            })
            .unwrap();
        store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: p.project.id.clone(),
                todo_id: todo.id,
                file_name: "a.png".to_string(),
                relative_path: "attachments/p1/a.png".to_string(),
                mime_type: "image/png".to_string(),
                file_size: 13,
            })
            .unwrap();

        let zip_path = tmp.path().join("backup.zip");
        let exported = export_archive_to_path(&store, &src_dir, &zip_path).unwrap();
        assert_eq!(exported.project_count, Some(1));
        assert_eq!(exported.attachment_count, Some(1));
        store.checkpoint_and_close().unwrap();

        // Import into a fresh data dir with existing data
        let dst_dir = tmp.path().join("dst");
        let dst_db = dst_dir.join("devmemo.db");
        fs::create_dir_all(dst_dir.join("attachments")).unwrap();
        let mut dst_store = SqliteStore::open(&dst_db).unwrap();
        dst_store
            .create_project(&CreateProjectInput {
                title: "将被覆盖的旧项目".to_string(),
                description: None,
                mode: None,
            })
            .unwrap();

        let inspected = inspect_backup_archive(&zip_path, &dst_dir).unwrap();
        let mut slot = Some(dst_store);
        let imported =
            import_archive_from_inspected(&mut slot, &dst_dir, &dst_db, &zip_path, &inspected)
                .unwrap();
        assert_eq!(imported.project_count, Some(1));
        assert_eq!(imported.attachment_count, Some(1));
        assert!(Path::new(imported.pre_import_backup_dir.as_ref().unwrap()).is_dir());

        let live = slot.unwrap();
        let projects = live.list_projects().unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].project.title, "备份项目");
        assert_eq!(
            fs::read(dst_dir.join("attachments").join("p1").join("a.png")).unwrap(),
            b"png-bytes-123"
        );
        live.checkpoint_and_close().unwrap();
    }

    #[test]
    fn imports_simulated_v1_0_0_a_backup_archive() {
        let tmp = tempfile::tempdir().unwrap();
        let old_dir = tmp.path().join("old");
        let old_db = old_dir.join("devmemo.db");
        let mut old_store = SqliteStore::open(&old_db).unwrap();
        old_store
            .create_project(&CreateProjectInput {
                title: "v1.0.0-a备份".to_string(),
                description: None,
                mode: None,
            })
            .unwrap();
        let snap = tmp.path().join("old_snap.db");
        old_store.export_snapshot_to_file(&snap).unwrap();
        old_store.checkpoint_and_close().unwrap();

        let db_bytes = fs::read(&snap).unwrap();
        let manifest = BackupManifest {
            format: BACKUP_FORMAT.to_string(),
            schema_version: 2,
            app_version: "version_1.0.0-a".to_string(),
            exported_at: now_ms(),
            project_count: 1,
            attachment_count: 0,
            db_sha256: sha256_hex_lower(&db_bytes),
        };

        let zip_path = tmp.path().join("v100.zip");
        {
            let f = File::create(&zip_path).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            zw.start_file("manifest.json", opts).unwrap();
            zw.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
            zw.start_file("devmemo.db", opts).unwrap();
            zw.write_all(&db_bytes).unwrap();
            zw.finish().unwrap();
        }

        let dst_dir = tmp.path().join("dst");
        fs::create_dir_all(&dst_dir).unwrap();
        let inspected = inspect_backup_archive(&zip_path, &dst_dir).unwrap();
        assert_eq!(inspected.manifest.app_version, "version_1.0.0-a");
    }

    #[test]
    fn rejects_zip_slip_bad_sha_and_future_version() {
        let tmp = tempfile::tempdir().unwrap();
        let data_dir = tmp.path().join("data");
        fs::create_dir_all(&data_dir).unwrap();

        // 1. Zip Slip
        let slip_zip = tmp.path().join("slip.zip");
        {
            let f = File::create(&slip_zip).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            zw.start_file("../evil.txt", opts).unwrap();
            zw.write_all(b"boom").unwrap();
            zw.finish().unwrap();
        }
        assert!(inspect_backup_archive(&slip_zip, &data_dir).is_err());

        // 2. Bad SHA-256
        let bad_sha_zip = tmp.path().join("badsha.zip");
        {
            let f = File::create(&bad_sha_zip).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            let manifest = BackupManifest {
                format: BACKUP_FORMAT.to_string(),
                schema_version: 2,
                app_version: "version_1.1.0-a".to_string(),
                exported_at: now_ms(),
                project_count: 0,
                attachment_count: 0,
                db_sha256: "0000000000000000000000000000000000000000000000000000000000000000"
                    .to_string(),
            };
            zw.start_file("manifest.json", opts).unwrap();
            zw.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
            zw.start_file("devmemo.db", opts).unwrap();
            let mut fake_db = SQLITE_MAGIC.to_vec();
            fake_db.extend_from_slice(&[0u8; 64]);
            zw.write_all(&fake_db).unwrap();
            zw.finish().unwrap();
        }
        assert!(inspect_backup_archive(&bad_sha_zip, &data_dir).is_err());

        // 3. Future version
        let future_zip = tmp.path().join("future.zip");
        {
            let f = File::create(&future_zip).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            let manifest = BackupManifest {
                format: BACKUP_FORMAT.to_string(),
                schema_version: 3,
                app_version: "version_2.0.0-a".to_string(),
                exported_at: now_ms(),
                project_count: 0,
                attachment_count: 0,
                db_sha256: String::new(),
            };
            zw.start_file("manifest.json", opts).unwrap();
            zw.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
            zw.start_file("devmemo.db", opts).unwrap();
            zw.write_all(SQLITE_MAGIC).unwrap();
            zw.finish().unwrap();
        }
        let err = inspect_backup_archive(&future_zip, &data_dir).unwrap_err();
        assert!(matches!(err, AppError::IncompatibleVersion(_)));
    }

    #[test]
    fn import_failure_automatically_rolls_back_original_data() {
        let tmp = tempfile::tempdir().unwrap();
        let data_dir = tmp.path().join("data");
        let db_path = data_dir.join("devmemo.db");
        fs::create_dir_all(data_dir.join("attachments").join("orig")).unwrap();
        fs::write(
            data_dir.join("attachments").join("orig").join("keep.png"),
            b"original-img",
        )
        .unwrap();

        let mut orig_store = SqliteStore::open(&db_path).unwrap();
        orig_store
            .create_project(&CreateProjectInput {
                title: "原始幸存项目".to_string(),
                description: None,
                mode: None,
            })
            .unwrap();

        // Craft an inspected payload with corrupted DB bytes to force reopen failure during Step 5
        let bad_inspected = InspectedBackupArchive {
            manifest: BackupManifest {
                format: BACKUP_FORMAT.to_string(),
                schema_version: 2,
                app_version: "version_1.1.0-a".to_string(),
                exported_at: now_ms(),
                project_count: 99,
                attachment_count: 0,
                db_sha256: String::new(),
            },
            db_bytes: b"corrupted-not-sqlite".to_vec(),
            attachment_entries: vec![("attachments/new/bad.png".to_string(), b"new".to_vec())],
        };

        let mut slot = Some(orig_store);
        let res = import_archive_from_inspected(
            &mut slot,
            &data_dir,
            &db_path,
            Path::new("fake.zip"),
            &bad_inspected,
        );
        assert!(res.is_err());

        // Original store and attachments must be restored!
        let live = slot.expect("store slot must recover after rollback");
        let projects = live.list_projects().unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].project.title, "原始幸存项目");
        assert_eq!(
            fs::read(data_dir.join("attachments").join("orig").join("keep.png")).unwrap(),
            b"original-img"
        );
        assert!(!data_dir.join("attachments").join("new").exists());
        live.checkpoint_and_close().unwrap();
    }
}
