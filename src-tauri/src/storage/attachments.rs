use std::fs;
use std::io::Cursor;
use std::path::{Component, Path, PathBuf};

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ColorType, DynamicImage, ImageEncoder};

use crate::core::models::new_id;
use crate::error::AppError;

pub const ALLOWED_IMAGE_EXTENSIONS: &[&str] = &[".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"];
const CLIPBOARD_PNG_OPTIMIZE_THRESHOLD_BYTES: usize = 128 * 1024;

pub(crate) fn is_image_fully_opaque(img: &DynamicImage) -> bool {
    match img {
        DynamicImage::ImageRgb8(_)
        | DynamicImage::ImageRgb16(_)
        | DynamicImage::ImageRgb32F(_)
        | DynamicImage::ImageLuma8(_)
        | DynamicImage::ImageLuma16(_) => true,
        _ => img.to_rgba8().pixels().all(|p| p[3] == 255),
    }
}

pub(crate) fn encode_best_png_bytes(img: &DynamicImage) -> Option<(Vec<u8>, bool)> {
    let opaque = is_image_fully_opaque(img);
    let mut out = Vec::new();
    if opaque {
        let rgb = img.to_rgb8();
        let encoder = PngEncoder::new_with_quality(
            Cursor::new(&mut out),
            CompressionType::Best,
            FilterType::Adaptive,
        );
        encoder
            .write_image(rgb.as_raw(), rgb.width(), rgb.height(), ColorType::Rgb8.into())
            .ok()?;
    } else {
        let rgba = img.to_rgba8();
        let encoder = PngEncoder::new_with_quality(
            Cursor::new(&mut out),
            CompressionType::Best,
            FilterType::Adaptive,
        );
        encoder
            .write_image(rgba.as_raw(), rgba.width(), rgba.height(), ColorType::Rgba8.into())
            .ok()?;
    }
    Some((out, opaque))
}

pub(crate) fn is_generic_clipboard_png_name(file_name: &str) -> bool {
    let trimmed = file_name.trim().to_ascii_lowercase();
    trimmed.is_empty()
        || trimmed == "image.png"
        || trimmed.starts_with("clipboard-")
        || trimmed.starts_with("pasted-")
}

/// Attempts lossless re-compression (stripping redundant alpha + Best/Adaptive PNG)
/// for large generic clipboard PNGs. Strictly returns `None` unless the output is
/// strictly smaller than `data`, guaranteeing `saved_size <= input_size`.
pub fn optimize_clipboard_png_if_smaller(
    file_name: &str,
    mime_type: &str,
    data: &[u8],
) -> Option<Vec<u8>> {
    let ext = extension_from_mime_or_name(mime_type, file_name);
    if ext != ".png" || data.len() <= CLIPBOARD_PNG_OPTIMIZE_THRESHOLD_BYTES {
        return None;
    }
    if !is_generic_clipboard_png_name(file_name) {
        return None;
    }
    let img = image::load_from_memory(data).ok()?;
    let (encoded, _) = encode_best_png_bytes(&img)?;
    if encoded.len() < data.len() {
        Some(encoded)
    } else {
        None
    }
}

pub fn is_allowed_image_extension(ext: &str) -> bool {
    let lower = ext.to_ascii_lowercase();
    ALLOWED_IMAGE_EXTENSIONS.contains(&lower.as_str())
}

pub fn mime_from_extension(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

pub fn extension_from_path(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{}", s.to_ascii_lowercase()))
        .unwrap_or_default()
}

pub fn extension_from_mime_or_name(mime_type: &str, file_name: &str) -> &'static str {
    let from_name = extension_from_path(Path::new(file_name));
    match from_name.as_str() {
        ".png" => return ".png",
        ".jpg" => return ".jpg",
        ".jpeg" => return ".jpeg",
        ".gif" => return ".gif",
        ".webp" => return ".webp",
        ".bmp" => return ".bmp",
        _ => {}
    }

    match mime_type.trim().to_ascii_lowercase().as_str() {
        "image/png" => ".png",
        "image/jpeg" | "image/jpg" => ".jpg",
        "image/gif" => ".gif",
        "image/webp" => ".webp",
        "image/bmp" => ".bmp",
        _ => ".png",
    }
}

#[derive(Debug, Clone)]
pub struct SavedAttachmentFile {
    pub id: String,
    pub file_name: String,
    pub relative_path: String,
    pub mime_type: String,
    pub file_size: i64,
    pub absolute_path: PathBuf,
}

#[derive(Debug, Clone)]
pub struct AttachmentStore {
    pub data_dir: PathBuf,
    pub attachments_dir: PathBuf,
}

impl AttachmentStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Result<Self, AppError> {
        let data_dir = fs::canonicalize(data_dir.as_ref())
            .unwrap_or_else(|_| data_dir.as_ref().to_path_buf());
        let attachments_dir = data_dir.join("attachments");
        fs::create_dir_all(&attachments_dir)?;
        Ok(Self {
            data_dir,
            attachments_dir,
        })
    }

    fn ensure_project_dir(&self, project_id: &str) -> Result<(String, PathBuf), AppError> {
        let safe_project_id: String = project_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if safe_project_id.is_empty() {
            return Err(AppError::validation("无效的项目 ID，无法创建附件目录。"));
        }
        let dir = self.attachments_dir.join(&safe_project_id);
        fs::create_dir_all(&dir)?;
        Ok((safe_project_id, dir))
    }

    pub fn copy_from_source_file(
        &self,
        project_id: &str,
        source_file_path: &Path,
    ) -> Result<SavedAttachmentFile, AppError> {
        let ext = extension_from_path(source_file_path);
        if !is_allowed_image_extension(&ext) {
            let label = if ext.is_empty() { "未知" } else { ext.as_str() };
            return Err(AppError::validation(format!("不支持的图片格式: {label}")));
        }

        let meta = fs::metadata(source_file_path)
            .map_err(|e| AppError::storage(format!("无法读取所选图片文件: {e}")))?;
        if !meta.is_file() {
            return Err(AppError::validation("选中的附件不是有效文件。"));
        }

        let id = new_id();
        let (safe_project_id, project_dir) = self.ensure_project_dir(project_id)?;
        let stored_name = format!("{id}{ext}");
        let dest_abs = project_dir.join(&stored_name);
        fs::copy(source_file_path, &dest_abs)?;

        let file_name = source_file_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| stored_name.clone());
        let relative_path = format!("attachments/{safe_project_id}/{stored_name}");

        Ok(SavedAttachmentFile {
            id,
            file_name,
            relative_path,
            mime_type: mime_from_extension(&ext).to_string(),
            file_size: meta.len() as i64,
            absolute_path: dest_abs,
        })
    }

    pub fn save_from_buffer(
        &self,
        project_id: &str,
        file_name: &str,
        mime_type: &str,
        data: &[u8],
    ) -> Result<SavedAttachmentFile, AppError> {
        let ext = extension_from_mime_or_name(mime_type, file_name);
        let id = new_id();
        let (safe_project_id, project_dir) = self.ensure_project_dir(project_id)?;
        let stored_name = format!("{id}{ext}");
        let dest_abs = project_dir.join(&stored_name);
        let optimized = optimize_clipboard_png_if_smaller(file_name, mime_type, data);
        let bytes_to_write: &[u8] = optimized.as_deref().unwrap_or(data);
        fs::write(&dest_abs, bytes_to_write)?;

        let relative_path = format!("attachments/{safe_project_id}/{stored_name}");
        let trimmed = file_name.trim();
        let final_file_name = if trimmed.is_empty() {
            format!("pasted-{}{ext}", &id[..8])
        } else {
            Path::new(trimmed)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| format!("pasted-{}{ext}", &id[..8]))
        };

        Ok(SavedAttachmentFile {
            id,
            file_name: final_file_name,
            relative_path,
            mime_type: mime_from_extension(ext).to_string(),
            file_size: bytes_to_write.len() as i64,
            absolute_path: dest_abs,
        })
    }

    pub fn resolve_safe_attachment_path(&self, relative_path: &str) -> Result<PathBuf, AppError> {
        if relative_path.contains('\0') {
            return Err(AppError::validation(format!(
                "不安全的附件路径（包含空字节）: {relative_path}"
            )));
        }

        let normalized = relative_path.replace('\\', "/");
        if normalized.starts_with('/') {
            // Allow stripping leading slashes only if not absolute Windows path
        }
        let stripped = normalized.trim_start_matches('/');
        let bytes = stripped.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return Err(AppError::validation(format!(
                "不安全的附件绝对路径: {relative_path}"
            )));
        }

        if !stripped.starts_with("attachments/") {
            return Err(AppError::validation(format!(
                "不安全的附件相对路径: {relative_path}"
            )));
        }

        let mut clean_rel = PathBuf::new();
        for seg in stripped.split('/') {
            if seg.is_empty() || seg == "." {
                continue;
            }
            if seg == ".." {
                return Err(AppError::validation(format!(
                    "附件路径存在目录穿越风险 (..): {relative_path}"
                )));
            }
            clean_rel.push(seg);
        }

        for comp in clean_rel.components() {
            if !matches!(comp, Component::Normal(_)) {
                return Err(AppError::validation(format!(
                    "附件路径包含非法组件: {relative_path}"
                )));
            }
        }

        let resolved = self.data_dir.join(&clean_rel);
        if !resolved.starts_with(&self.attachments_dir) {
            return Err(AppError::validation(format!(
                "附件路径超出存储根目录: {relative_path}"
            )));
        }

        // Defend against symlink/junction escape when target exists
        if resolved.exists() {
            let canon_base = fs::canonicalize(&self.attachments_dir).unwrap_or_else(|_| self.attachments_dir.clone());
            let canon_target = fs::canonicalize(&resolved).map_err(|e| {
                AppError::storage(format!("无法解析附件真实路径: {e}"))
            })?;
            if !canon_target.starts_with(&canon_base) {
                return Err(AppError::validation(format!(
                    "附件真实路径超出存储根目录: {relative_path}"
                )));
            }
        }

        Ok(resolved)
    }

    pub fn remove_physical_file(&self, relative_path: &str) {
        if let Ok(abs_path) = self.resolve_safe_attachment_path(relative_path) {
            if abs_path.is_file() {
                let _ = fs::remove_file(abs_path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_disallowed_extensions_and_path_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(tmp.path()).unwrap();

        let bad_file = tmp.path().join("script.exe");
        fs::write(&bad_file, b"mz").unwrap();
        assert!(store.copy_from_source_file("proj-1", &bad_file).is_err());

        let good_file = tmp.path().join("pic.png");
        fs::write(&good_file, b"pngdata").unwrap();
        let saved = store.copy_from_source_file("proj/1*bad!", &good_file).unwrap();
        assert!(saved.relative_path.starts_with("attachments/proj1bad/"));
        assert!(store.resolve_safe_attachment_path(&saved.relative_path).is_ok());

        // Traversal & absolute attacks
        assert!(store.resolve_safe_attachment_path("attachments/../../etc/passwd").is_err());
        assert!(store.resolve_safe_attachment_path("attachments/..\\secret.db").is_err());
        assert!(store.resolve_safe_attachment_path("C:\\Windows\\System32\\a.png").is_err());
        assert!(store.resolve_safe_attachment_path("other/a.png").is_err());
        assert!(store.resolve_safe_attachment_path("attachments/a\0.png").is_err());
    }

    #[test]
    fn save_buffer_and_remove_file() {
        let tmp = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(tmp.path()).unwrap();

        let saved = store
            .save_from_buffer("p1", "", "image/jpeg", b"fakejpg")
            .unwrap();
        assert!(saved.relative_path.ends_with(".jpg"));
        assert!(saved.file_name.ends_with(".jpg"));
        assert!(saved.absolute_path.is_file());

        store.remove_physical_file(&saved.relative_path);
        assert!(!saved.absolute_path.exists());
    }

    #[test]
    fn optimize_clipboard_png_never_grows_and_shrinks_fast_rgba() {
        // Build a large opaque image encoded with CompressionType::Fast + Rgba8 (simulates inflated WebView2 paste)
        let width = 320u32;
        let height = 240u32;
        let mut rgba = image::RgbaImage::new(width, height);
        for y in 0..height {
            for x in 0..width {
                let r = ((x * 3 + y * 5) % 256) as u8;
                let g = ((x * 7 ^ y * 11) % 256) as u8;
                let b = ((x * 13 + y * 2) % 256) as u8;
                rgba.put_pixel(x, y, image::Rgba([r, g, b, 255]));
            }
        }
        let mut bloated = Vec::new();
        PngEncoder::new_with_quality(
            Cursor::new(&mut bloated),
            CompressionType::Fast,
            FilterType::NoFilter,
        )
        .write_image(rgba.as_raw(), width, height, ColorType::Rgba8.into())
        .unwrap();
        assert!(bloated.len() > CLIPBOARD_PNG_OPTIMIZE_THRESHOLD_BYTES);

        let optimized = optimize_clipboard_png_if_smaller("image.png", "image/png", &bloated)
            .expect("should produce smaller PNG");
        assert!(optimized.len() < bloated.len());

        // Re-running on already-best PNG must never return a larger buffer
        if let Some(second) = optimize_clipboard_png_if_smaller("image.png", "image/png", &optimized) {
            assert!(second.len() < optimized.len());
        }

        // Non-generic file names are preserved untouched
        assert!(optimize_clipboard_png_if_smaller("original-photo.png", "image/png", &bloated).is_none());

        // save_from_buffer enforces saved_size <= input_size
        let tmp = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(tmp.path()).unwrap();
        let saved = store
            .save_from_buffer("p1", "image.png", "image/png", &bloated)
            .unwrap();
        assert!(saved.file_size <= bloated.len() as i64);
        assert_eq!(saved.file_size, optimized.len() as i64);
    }
}
