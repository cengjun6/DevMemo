#[cfg(not(windows))]
use std::path::Path;

#[cfg(not(windows))]
use crate::core::models::ClipboardImageData;
#[cfg(not(windows))]
use crate::error::AppError;

#[cfg(windows)]
mod win_impl {
    use std::ffi::c_void;
    use std::fs;
    use std::io::Cursor;
    use std::path::{Path, PathBuf};
    use std::ptr;
    use std::thread;
    use std::time::Duration;

    use image::codecs::jpeg::JpegEncoder;
    use image::DynamicImage;
    use percent_encoding::percent_decode_str;
    use windows::core::w;
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable,
        OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
    };
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    use crate::core::models::ClipboardImageData;
    use crate::error::AppError;
    use crate::storage::attachments::{
        encode_best_png_bytes, extension_from_path, is_allowed_image_extension, mime_from_extension,
    };

    const CF_DIB: u32 = 8;
    const CF_HDROP: u32 = 15;
    const CF_DIBV5: u32 = 17;
    const BI_BITFIELDS: u32 = 3;
    const BI_ALPHABITFIELDS: u32 = 6;
    const DIB_JPEG_FALLBACK_PNG_THRESHOLD: usize = 384 * 1024;

    struct ClipboardGuard;

    impl ClipboardGuard {
        fn open() -> Result<Self, AppError> {
            let mut last_err = None;
            for attempt in 0..5 {
                let res = unsafe { OpenClipboard(HWND::default()) };
                match res {
                    Ok(()) => return Ok(Self),
                    Err(e) => {
                        last_err = Some(e);
                        if attempt < 4 {
                            thread::sleep(Duration::from_millis(15));
                        }
                    }
                }
            }
            Err(AppError::platform(format!(
                "无法打开系统剪贴板: {}",
                last_err.map(|e| e.to_string()).unwrap_or_default()
            )))
        }
    }

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }

    fn read_clipboard_bytes(format: u32) -> Option<Vec<u8>> {
        unsafe {
            if IsClipboardFormatAvailable(format).is_err() {
                return None;
            }
            let handle: HANDLE = GetClipboardData(format).ok()?;
            let hglobal = HGLOBAL(handle.0);
            let size = GlobalSize(hglobal);
            if size == 0 {
                return None;
            }
            let ptr = GlobalLock(hglobal);
            if ptr.is_null() {
                return None;
            }
            let slice = std::slice::from_raw_parts(ptr as *const u8, size);
            let data = slice.to_vec();
            let _ = GlobalUnlock(hglobal);
            Some(data)
        }
    }

    fn dib_to_bmp_bytes(dib: &[u8]) -> Option<Vec<u8>> {
        if dib.len() < 40 {
            return None;
        }
        let bi_size = u32::from_le_bytes(dib[0..4].try_into().ok()?);
        if (bi_size as usize) < 40 || (bi_size as usize) > dib.len() {
            return None;
        }
        let bi_bit_count = u16::from_le_bytes(dib[14..16].try_into().ok()?);
        let bi_compression = u32::from_le_bytes(dib[16..20].try_into().ok()?);
        let bi_clr_used = u32::from_le_bytes(dib[32..36].try_into().ok()?);

        let bitfields_size: u32 = if bi_size == 40 {
            if bi_compression == BI_BITFIELDS {
                12
            } else if bi_compression == BI_ALPHABITFIELDS {
                16
            } else {
                0
            }
        } else {
            0
        };

        let color_table_size: u32 = if bi_clr_used > 0 {
            bi_clr_used.saturating_mul(4)
        } else if bi_bit_count <= 8 {
            (1u32 << bi_bit_count).saturating_mul(4)
        } else {
            0
        };

        let bf_off_bits = 14u32
            .saturating_add(bi_size)
            .saturating_add(bitfields_size)
            .saturating_add(color_table_size);
        let bf_size = 14u32.saturating_add(dib.len() as u32);

        let mut bmp = Vec::with_capacity(14 + dib.len());
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&bf_size.to_le_bytes());
        bmp.extend_from_slice(&0u16.to_le_bytes()); // reserved1
        bmp.extend_from_slice(&0u16.to_le_bytes()); // reserved2
        bmp.extend_from_slice(&bf_off_bits.to_le_bytes());
        bmp.extend_from_slice(dib);
        Some(bmp)
    }

    fn is_valid_magic(ext: &str, bytes: &[u8]) -> bool {
        match ext {
            ".png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            ".jpg" => bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF,
            ".gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            ".webp" => bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
            _ => false,
        }
    }

    fn try_read_registered_format(format_name: &[u16], file_name: &str, mime_type: &str, ext: &str) -> Option<ClipboardImageData> {
        let fmt = unsafe { RegisterClipboardFormatW(windows::core::PCWSTR(format_name.as_ptr())) };
        if fmt == 0 {
            return None;
        }
        let bytes = read_clipboard_bytes(fmt)?;
        // GlobalSize can include trailing padding on some apps, keep full valid stream if magic matches
        if !is_valid_magic(ext, &bytes) {
            return None;
        }
        Some(ClipboardImageData {
            file_name: file_name.to_string(),
            mime_type: mime_type.to_string(),
            data: bytes,
        })
    }

    fn try_read_precompressed_clipboard_image() -> Option<ClipboardImageData> {
        let candidates: [(&str, &str, &str, &str); 6] = [
            ("PNG", "clipboard-image.png", "image/png", ".png"),
            ("image/png", "clipboard-image.png", "image/png", ".png"),
            ("JFIF", "clipboard-image.jpg", "image/jpeg", ".jpg"),
            ("image/jpeg", "clipboard-image.jpg", "image/jpeg", ".jpg"),
            ("GIF", "clipboard-image.gif", "image/gif", ".gif"),
            ("image/webp", "clipboard-image.webp", "image/webp", ".webp"),
        ];
        for (fmt_name, file_name, mime_type, ext) in candidates {
            let wide: Vec<u16> = fmt_name.encode_utf16().chain(std::iter::once(0)).collect();
            if let Some(img) = try_read_registered_format(&wide, file_name, mime_type, ext) {
                return Some(img);
            }
        }
        None
    }

    pub(crate) fn encode_optimized_image(img: &DynamicImage) -> Option<ClipboardImageData> {
        let (png_bytes, opaque) = encode_best_png_bytes(img)?;
        if opaque && png_bytes.len() > DIB_JPEG_FALLBACK_PNG_THRESHOLD {
            let rgb = img.to_rgb8();
            let mut jpeg_bytes = Vec::new();
            let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_bytes, 88);
            if encoder.encode_image(&rgb).is_ok() && jpeg_bytes.len() * 2 < png_bytes.len() {
                return Some(ClipboardImageData {
                    file_name: "clipboard-image.jpg".to_string(),
                    mime_type: "image/jpeg".to_string(),
                    data: jpeg_bytes,
                });
            }
        }
        Some(ClipboardImageData {
            file_name: "clipboard-image.png".to_string(),
            mime_type: "image/png".to_string(),
            data: png_bytes,
        })
    }

    fn try_decode_dib_to_optimized_image(format: u32) -> Option<ClipboardImageData> {
        let dib = read_clipboard_bytes(format)?;
        let bmp = dib_to_bmp_bytes(&dib)?;
        let img = image::load_from_memory_with_format(&bmp, image::ImageFormat::Bmp).ok()?;
        encode_optimized_image(&img)
    }

    fn is_valid_image_file(path: &Path) -> bool {
        let ext = extension_from_path(path);
        is_allowed_image_extension(&ext) && path.is_file()
    }

    fn read_image_file(path: &Path) -> Option<ClipboardImageData> {
        if !is_valid_image_file(path) {
            return None;
        }
        let data = fs::read(path).ok()?;
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "clipboard-image.png".to_string());
        let mime_type = mime_from_extension(&extension_from_path(path)).to_string();
        Some(ClipboardImageData {
            file_name,
            mime_type,
            data,
        })
    }

    fn try_read_hdrop() -> Option<PathBuf> {
        unsafe {
            if IsClipboardFormatAvailable(CF_HDROP).is_err() {
                return None;
            }
            let handle = GetClipboardData(CF_HDROP).ok()?;
            let hdrop = HDROP(handle.0);
            let len = DragQueryFileW(hdrop, 0, None);
            if len == 0 {
                return None;
            }
            let mut buf = vec![0u16; (len as usize) + 1];
            let copied = DragQueryFileW(hdrop, 0, Some(&mut buf));
            if copied == 0 {
                return None;
            }
            let text = String::from_utf16_lossy(&buf[..copied as usize])
                .trim()
                .to_string();
            if text.is_empty() {
                None
            } else {
                Some(PathBuf::from(text))
            }
        }
    }

    fn try_read_filename_w() -> Option<PathBuf> {
        let fmt = unsafe { RegisterClipboardFormatW(w!("FileNameW")) };
        if fmt == 0 {
            return None;
        }
        let bytes = read_clipboard_bytes(fmt)?;
        if bytes.len() < 2 {
            return None;
        }
        let mut u16_words = Vec::with_capacity(bytes.len() / 2);
        for chunk in bytes.chunks_exact(2) {
            let word = u16::from_le_bytes([chunk[0], chunk[1]]);
            if word == 0 {
                break;
            }
            u16_words.push(word);
        }
        let text = String::from_utf16_lossy(&u16_words).trim().to_string();
        if text.is_empty() {
            None
        } else {
            Some(PathBuf::from(text))
        }
    }

    fn extract_file_url_from_html(html: &str) -> Option<PathBuf> {
        let lower = html.to_ascii_lowercase();
        let mut search_from = 0usize;
        while let Some(rel_img) = lower[search_from..].find("<img") {
            let img_start = search_from + rel_img;
            let tag_end = lower[img_start..].find('>')?;
            let tag = &html[img_start..img_start + tag_end];
            let tag_lower = &lower[img_start..img_start + tag_end];

            if let Some(src_idx) = tag_lower.find("src=") {
                let after_eq = &tag[src_idx + 4..];
                let quote = after_eq.chars().next()?;
                let raw_url = if quote == '"' || quote == '\'' {
                    let rest = &after_eq[1..];
                    let end = rest.find(quote)?;
                    &rest[..end]
                } else {
                    after_eq.split_whitespace().next()?
                };
                let unescaped = raw_url.replace("&amp;", "&").replace("&AMP;", "&");
                let unescaped_lower = unescaped.to_ascii_lowercase();
                if unescaped_lower.starts_with("file://") {
                    let without_scheme = if unescaped_lower.starts_with("file:///") {
                        &unescaped[8..]
                    } else {
                        &unescaped[7..]
                    };
                    let decoded = percent_decode_str(without_scheme)
                        .decode_utf8_lossy()
                        .into_owned();
                    let win_path = decoded.replace('/', "\\");
                    let candidate = PathBuf::from(win_path.trim());
                    if is_valid_image_file(&candidate) {
                        return Some(candidate);
                    }
                }
            }
            search_from = img_start + tag_end + 1;
        }
        None
    }

    fn try_read_html_file_image() -> Option<PathBuf> {
        let fmt = unsafe { RegisterClipboardFormatW(w!("HTML Format")) };
        if fmt == 0 {
            return None;
        }
        let bytes = read_clipboard_bytes(fmt)?;
        let html = String::from_utf8_lossy(&bytes);
        extract_file_url_from_html(&html)
    }

    pub fn read_clipboard_image() -> Result<Option<ClipboardImageData>, AppError> {
        let _guard = ClipboardGuard::open()?;

        // Priority 1: Original files (CF_HDROP -> FileNameW -> HTML Format file:///)
        if let Some(path) = try_read_hdrop() {
            if let Some(img) = read_image_file(&path) {
                return Ok(Some(img));
            }
        }
        if let Some(path) = try_read_filename_w() {
            if let Some(img) = read_image_file(&path) {
                return Ok(Some(img));
            }
        }
        if let Some(path) = try_read_html_file_image() {
            if let Some(img) = read_image_file(&path) {
                return Ok(Some(img));
            }
        }

        // Priority 2: Pre-compressed clipboard formats (PNG / JPEG / GIF / WebP)
        if let Some(img) = try_read_precompressed_clipboard_image() {
            return Ok(Some(img));
        }

        // Priority 3: Raw DIB fallback with opaque RGB8 + Best PNG + photo JPEG fallback
        if let Some(img) = try_decode_dib_to_optimized_image(CF_DIBV5) {
            return Ok(Some(img));
        }
        if let Some(img) = try_decode_dib_to_optimized_image(CF_DIB) {
            return Ok(Some(img));
        }

        Ok(None)
    }

    fn rgba_to_24bpp_white_bg_dib(rgba: &image::RgbaImage) -> Vec<u8> {
        let width = rgba.width();
        let height = rgba.height();
        let stride = ((width * 3 + 3) / 4) * 4;
        let pixel_bytes_len = (stride as usize) * (height as usize);
        let mut dib = Vec::with_capacity(40 + pixel_bytes_len);

        // BITMAPINFOHEADER (40 bytes)
        dib.extend_from_slice(&40u32.to_le_bytes()); // biSize
        dib.extend_from_slice(&(width as i32).to_le_bytes()); // biWidth
        dib.extend_from_slice(&(height as i32).to_le_bytes()); // biHeight (positive = bottom-up)
        dib.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
        dib.extend_from_slice(&24u16.to_le_bytes()); // biBitCount
        dib.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
        dib.extend_from_slice(&(pixel_bytes_len as u32).to_le_bytes()); // biSizeImage
        dib.extend_from_slice(&0i32.to_le_bytes()); // biXPelsPerMeter
        dib.extend_from_slice(&0i32.to_le_bytes()); // biYPelsPerMeter
        dib.extend_from_slice(&0u32.to_le_bytes()); // biClrUsed
        dib.extend_from_slice(&0u32.to_le_bytes()); // biClrImportant

        // Bottom-up rows, BGR with white alpha-compositing
        let mut row_buf = vec![0u8; stride as usize];
        for y in (0..height).rev() {
            row_buf.fill(0);
            for x in 0..width {
                let p = rgba.get_pixel(x, y);
                let alpha = p[3] as f32 / 255.0;
                let inv = 1.0 - alpha;
                let r = (p[0] as f32 * alpha + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
                let g = (p[1] as f32 * alpha + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
                let b = (p[2] as f32 * alpha + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
                let base = (x as usize) * 3;
                row_buf[base] = b;
                row_buf[base + 1] = g;
                row_buf[base + 2] = r;
            }
            dib.extend_from_slice(&row_buf);
        }

        dib
    }

    fn set_clipboard_bytes(format: u32, data: &[u8]) -> Result<(), AppError> {
        unsafe {
            let hglobal = GlobalAlloc(GMEM_MOVEABLE, data.len())
                .map_err(|e| AppError::platform(format!("分配剪贴板内存失败: {e}")))?;
            let dst = GlobalLock(hglobal);
            if dst.is_null() {
                let _ = GlobalFree(hglobal);
                return Err(AppError::platform("锁定剪贴板内存失败。"));
            }
            ptr::copy_nonoverlapping(data.as_ptr(), dst as *mut u8, data.len());
            let _ = GlobalUnlock(hglobal);

            let res = SetClipboardData(format, HANDLE(hglobal.0 as *mut c_void));
            if res.is_err() {
                let _ = GlobalFree(hglobal);
                return Err(AppError::platform("写入系统剪贴板失败。"));
            }
            Ok(())
        }
    }

    pub fn copy_image_to_clipboard(abs_path: &Path) -> Result<bool, AppError> {
        if !abs_path.is_file() {
            return Ok(false);
        }
        let raw_bytes = fs::read(abs_path)?;
        let img = match image::load_from_memory(&raw_bytes) {
            Ok(i) => i,
            Err(_) => return Ok(false),
        };
        let rgba = img.to_rgba8();
        let dib = rgba_to_24bpp_white_bg_dib(&rgba);

        let ext = extension_from_path(abs_path);
        let png_bytes = if ext == ".png" {
            // Preserve exact original PNG bytes when copying a PNG file
            raw_bytes
        } else {
            encode_best_png_bytes(&img)
                .map(|(b, _)| b)
                .unwrap_or_default()
        };

        let _guard = ClipboardGuard::open()?;
        unsafe {
            EmptyClipboard()
                .map_err(|e| AppError::platform(format!("清空剪贴板失败: {e}")))?;
        }
        set_clipboard_bytes(CF_DIB, &dib)?;

        if !png_bytes.is_empty() {
            let png_fmt = unsafe { RegisterClipboardFormatW(w!("PNG")) };
            if png_fmt != 0 {
                let _ = set_clipboard_bytes(png_fmt, &png_bytes);
            }
        }
        Ok(true)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn extracts_file_url_from_html_snippet() {
            let tmp = tempfile::tempdir().unwrap();
            let img_path = tmp.path().join("截图 1.png");
            fs::write(&img_path, b"png").unwrap();
            let encoded = img_path
                .to_string_lossy()
                .replace('\\', "/")
                .replace(' ', "%20");
            let html = format!(r#"<html><body><IMG SRC="file:///{encoded}?v=1" /></body></html>"#);
            // Strip query not part of path test: without query
            let html_clean = format!(r#"<html><body><IMG SRC='file:///{encoded}' /></body></html>"#);
            assert_eq!(extract_file_url_from_html(&html_clean), Some(img_path));
            let _ = html;
        }

        #[test]
        fn validates_precompressed_image_magic() {
            assert!(is_valid_magic(".png", b"\x89PNG\r\n\x1a\nrest"));
            assert!(!is_valid_magic(".png", b"NOTPNG"));
            assert!(is_valid_magic(".jpg", &[0xFF, 0xD8, 0xFF, 0xE0]));
            assert!(!is_valid_magic(".jpg", &[0x00, 0x00, 0x00]));
            assert!(is_valid_magic(".gif", b"GIF89a..."));
            assert!(is_valid_magic(".webp", b"RIFF1234WEBP..."));
        }

        #[test]
        fn encode_optimized_image_uses_jpeg_for_large_noisy_opaque_dib() {
            let width = 800u32;
            let height = 600u32;
            let mut rgb = image::RgbImage::new(width, height);
            let mut seed: u32 = 0x1234_5678;
            let mut next_noise = || -> i32 {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                ((seed >> 24) & 0x3F) as i32 - 32
            };
            for y in 0..height {
                for x in 0..width {
                    let fx = x as f32 / width as f32;
                    let fy = y as f32 / height as f32;
                    let r = ((fx * 200.0 + (fx * 12.0).sin() * 25.0) as i32 + next_noise()).clamp(0, 255) as u8;
                    let g = ((fy * 200.0 + (fy * 10.0).cos() * 25.0) as i32 + next_noise()).clamp(0, 255) as u8;
                    let b = (((fx + fy) * 100.0 + ((fx - fy) * 15.0).sin() * 25.0) as i32 + next_noise()).clamp(0, 255) as u8;
                    rgb.put_pixel(x, y, image::Rgb([r, g, b]));
                }
            }
            let encoded = encode_optimized_image(&DynamicImage::ImageRgb8(rgb)).unwrap();
            assert_eq!(encoded.mime_type, "image/jpeg");
            assert_eq!(encoded.file_name, "clipboard-image.jpg");
        }
    }
}

#[cfg(windows)]
pub use win_impl::{copy_image_to_clipboard, read_clipboard_image};

#[cfg(not(windows))]
pub fn read_clipboard_image() -> Result<Option<ClipboardImageData>, AppError> {
    Ok(None)
}

#[cfg(not(windows))]
pub fn copy_image_to_clipboard(_abs_path: &Path) -> Result<bool, AppError> {
    Ok(false)
}
