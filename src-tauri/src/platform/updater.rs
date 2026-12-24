use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Deserialize;
use tauri::{AppHandle, Emitter};

use crate::core::models::{
    now_ms, UpdateCheckResult, UpdateCheckStatus, UpdateDownloadProgressEvent,
    UpdateDownloadResult, UpdateDownloadStatus, APP_VERSION,
};
use crate::core::version::{compare_app_version, parse_app_version};
use crate::error::AppError;
use crate::platform::window_mgr::{DETACHED_WINDOW_LABEL, MAIN_WINDOW_LABEL};
use crate::state::AppState;

pub const GITHUB_REPO_OWNER: &str = "cengjun6";
pub const GITHUB_REPO_NAME: &str = "DevMemo";
pub const GITHUB_REPO_URL: &str = "https://github.com/cengjun6/DevMemo";
pub const GITHUB_RELEASES_PAGE_URL: &str = "https://github.com/cengjun6/DevMemo/releases";
const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/cengjun6/DevMemo/releases?per_page=15";
const UPDATE_DOWNLOAD_PROGRESS_EVENT: &str = "update:downloadProgress";

#[derive(Debug, Clone, Deserialize)]
pub struct GithubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GithubRelease {
    #[serde(default)]
    pub tag_name: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedHttpsUrl {
    pub host: String,
    pub port: u16,
    pub path_and_query: String,
}

pub fn parse_https_url(url: &str) -> Option<ParsedHttpsUrl> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("HTTPS://"))?;
    let (authority, path_and_query) = match rest.find('/') {
        Some(idx) => {
            let p = &rest[idx..];
            let p = p.split('#').next().unwrap_or(p);
            (&rest[..idx], if p.is_empty() { "/" } else { p })
        }
        None => {
            let auth = rest.split(['?', '#']).next().unwrap_or(rest);
            let q = rest.find('?').map(|i| &rest[i..]).unwrap_or("");
            if q.is_empty() {
                (auth, "/")
            } else {
                // Keep path as "/?..."
                return Some(ParsedHttpsUrl {
                    host: auth.split('@').next_back()?.split(':').next()?.to_ascii_lowercase(),
                    port: auth
                        .split('@')
                        .next_back()?
                        .split_once(':')
                        .and_then(|(_, p)| p.parse::<u16>().ok())
                        .unwrap_or(443),
                    path_and_query: format!("/{}", q.split('#').next().unwrap_or(q)),
                });
            }
        }
    };

    let host_port = authority.split('@').next_back()?;
    let (host, port) = match host_port.split_once(':') {
        Some((h, p)) => (h.to_ascii_lowercase(), p.parse::<u16>().ok()?),
        None => (host_port.to_ascii_lowercase(), 443),
    };
    if host.is_empty() {
        return None;
    }
    Some(ParsedHttpsUrl {
        host,
        port,
        path_and_query: path_and_query.to_string(),
    })
}

pub fn updates_temp_dir() -> PathBuf {
    std::env::temp_dir().join("DevMemo-Updates")
}

pub fn is_allowed_external_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed.contains('\r')
        || trimmed.contains('\n')
        || trimmed.contains('\0')
    {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

pub fn is_allowed_github_download_url(url: &str) -> bool {
    let Some(parsed) = parse_https_url(url) else {
        return false;
    };
    let host = parsed.host.as_str();
    host == "github.com"
        || host.ends_with(".github.com")
        || host == "githubusercontent.com"
        || host.ends_with(".githubusercontent.com")
}

pub fn sanitize_asset_name(raw_name: &str) -> String {
    let base = Path::new(raw_name.trim())
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("DevMemo-setup.exe");
    let mut cleaned: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if cleaned.is_empty() || cleaned == ".exe" {
        cleaned = "DevMemo-setup.exe".to_string();
    }
    if !cleaned.to_ascii_lowercase().ends_with(".exe") {
        cleaned.push_str(".exe");
    }
    cleaned
}

fn select_windows_installer_asset(assets: &[GithubReleaseAsset]) -> Option<&GithubReleaseAsset> {
    let setup_match = assets.iter().find(|a| {
        let lower = a.name.to_ascii_lowercase();
        lower.ends_with(".exe") && lower.contains("setup")
    });
    if setup_match.is_some() {
        return setup_match;
    }
    assets
        .iter()
        .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
}

fn truncate_release_notes(body: Option<&str>) -> Option<String> {
    let raw = body?.trim();
    if raw.is_empty() {
        return None;
    }
    let mut out = String::new();
    let mut count = 0usize;
    for ch in raw.chars() {
        if count >= 4000 {
            out.push_str("\n...");
            break;
        }
        out.push(ch);
        count += 1;
    }
    Some(out)
}

pub fn select_latest_release(
    releases: &[GithubRelease],
    current_version: &str,
    checked_at: i64,
) -> UpdateCheckResult {
    let mut best: Option<(&GithubRelease, String)> = None;

    for release in releases {
        if release.draft {
            continue;
        }
        let candidate_ver = if !release.tag_name.trim().is_empty()
            && parse_app_version(&release.tag_name).is_some()
        {
            release.tag_name.trim().to_string()
        } else if !release.name.trim().is_empty() && parse_app_version(&release.name).is_some() {
            release.name.trim().to_string()
        } else {
            continue;
        };

        let is_newer_than_best = match &best {
            None => true,
            Some((_, best_ver)) => matches!(
                compare_app_version(&candidate_ver, best_ver),
                Some(std::cmp::Ordering::Greater)
            ),
        };
        if is_newer_than_best {
            best = Some((release, candidate_ver));
        }
    }

    let Some((latest_release, latest_ver)) = best else {
        return UpdateCheckResult {
            status: UpdateCheckStatus::UpToDate,
            current_version: current_version.to_string(),
            channel: "github".to_string(),
            repo_url: Some(GITHUB_REPO_URL.to_string()),
            latest_version: None,
            download_url: None,
            release_url: Some(GITHUB_RELEASES_PAGE_URL.to_string()),
            release_notes: None,
            asset_name: None,
            asset_size: None,
            message: format!("当前已是最新版本（{current_version}），暂无可检测到的已发布版本。"),
            checked_at,
        };
    };

    let cmp = compare_app_version(&latest_ver, current_version);
    if matches!(cmp, Some(std::cmp::Ordering::Greater)) {
        let asset = select_windows_installer_asset(&latest_release.assets);
        let release_url = if latest_release.html_url.trim().is_empty() {
            GITHUB_RELEASES_PAGE_URL.to_string()
        } else {
            latest_release.html_url.trim().to_string()
        };
        UpdateCheckResult {
            status: UpdateCheckStatus::Available,
            current_version: current_version.to_string(),
            channel: "github".to_string(),
            repo_url: Some(GITHUB_REPO_URL.to_string()),
            latest_version: Some(latest_ver.clone()),
            download_url: asset.map(|a| a.browser_download_url.clone()),
            release_url: Some(release_url),
            release_notes: truncate_release_notes(latest_release.body.as_deref()),
            asset_name: asset.map(|a| a.name.clone()),
            asset_size: asset.map(|a| a.size.min(i64::MAX as u64) as i64),
            message: format!("发现新版本：{latest_ver}（当前版本：{current_version}）。"),
            checked_at,
        }
    } else {
        UpdateCheckResult {
            status: UpdateCheckStatus::UpToDate,
            current_version: current_version.to_string(),
            channel: "github".to_string(),
            repo_url: Some(GITHUB_REPO_URL.to_string()),
            latest_version: Some(latest_ver),
            download_url: None,
            release_url: Some(if latest_release.html_url.trim().is_empty() {
                GITHUB_RELEASES_PAGE_URL.to_string()
            } else {
                latest_release.html_url.trim().to_string()
            }),
            release_notes: None,
            asset_name: None,
            asset_size: None,
            message: format!("当前已是最新版本（{current_version}）。"),
            checked_at,
        }
    }
}

fn emit_download_progress(app: &AppHandle, payload: UpdateDownloadProgressEvent) {
    for label in [MAIN_WINDOW_LABEL, DETACHED_WINDOW_LABEL] {
        let _ = app.emit_to(label, UPDATE_DOWNLOAD_PROGRESS_EVENT, payload.clone());
    }
}

fn verify_mz_header(path: &Path) -> Result<u64, AppError> {
    let meta = fs::metadata(path)
        .map_err(|e| AppError::platform(format!("无法读取安装包文件信息: {e}")))?;
    if meta.len() < 2 {
        return Err(AppError::platform("下载的安装包文件为空或已损坏。"));
    }
    let mut f = File::open(path)
        .map_err(|e| AppError::platform(format!("无法打开安装包文件校验: {e}")))?;
    let mut magic = [0u8; 2];
    f.read_exact(&mut magic)
        .map_err(|e| AppError::platform(format!("读取安装包文件头失败: {e}")))?;
    if magic != [0x4D, 0x5A] {
        return Err(AppError::platform("下载文件不是有效的 Windows 安装程序（缺少 MZ 头）。"));
    }
    Ok(meta.len())
}

#[cfg(windows)]
mod winhttp_impl {
    use std::ffi::c_void;
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use windows::core::{w, PCWSTR};
    use windows::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
        WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_OPTION_REDIRECT_POLICY,
        WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP, WINHTTP_QUERY_CONTENT_LENGTH,
        WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    use super::parse_https_url;
    use crate::core::models::APP_VERSION;
    use crate::error::AppError;

    struct WinHttpHandle(*mut c_void);

    impl Drop for WinHttpHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn open_session(timeout_ms: i32) -> Result<WinHttpHandle, AppError> {
        let ua = to_wide(&format!("DevMemo/{APP_VERSION}"));
        let mut h = unsafe {
            WinHttpOpen(
                PCWSTR(ua.as_ptr()),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                PCWSTR::null(),
                PCWSTR::null(),
                0,
            )
        };
        if h.is_null() {
            h = unsafe {
                WinHttpOpen(
                    PCWSTR(ua.as_ptr()),
                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    0,
                )
            };
        }
        if h.is_null() {
            return Err(AppError::platform("初始化 Windows WinHTTP 会话失败。"));
        }
        unsafe {
            let _ = WinHttpSetTimeouts(h, timeout_ms, timeout_ms, timeout_ms, timeout_ms);
        }
        Ok(WinHttpHandle(h))
    }

    fn send_get_request(
        url: &str,
        extra_headers: Option<&str>,
        timeout_ms: i32,
    ) -> Result<(WinHttpHandle, WinHttpHandle, WinHttpHandle, u32, Option<i64>), AppError> {
        let parsed = parse_https_url(url)
            .ok_or_else(|| AppError::validation("无效的 HTTPS 更新地址。"))?;
        let session = open_session(timeout_ms)?;

        let host_w = to_wide(&parsed.host);
        let conn_ptr = unsafe { WinHttpConnect(session.0, PCWSTR(host_w.as_ptr()), parsed.port, 0) };
        if conn_ptr.is_null() {
            return Err(AppError::platform(format!("连接服务器 {} 失败。", parsed.host)));
        }
        let conn = WinHttpHandle(conn_ptr);

        let path_w = to_wide(&parsed.path_and_query);
        let req_ptr = unsafe {
            WinHttpOpenRequest(
                conn.0,
                w!("GET"),
                PCWSTR(path_w.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                std::ptr::null(),
                WINHTTP_FLAG_SECURE,
            )
        };
        if req_ptr.is_null() {
            return Err(AppError::platform("创建 HTTPS 请求失败。"));
        }
        let req = WinHttpHandle(req_ptr);

        // Enforce HTTPS->HTTPS redirects only (blocks downgrade to HTTP)
        let policy_bytes = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP.to_ne_bytes();
        unsafe {
            let _ = WinHttpSetOption(
                Some(req.0),
                WINHTTP_OPTION_REDIRECT_POLICY,
                Some(&policy_bytes),
            );
        }

        let headers_w: Option<Vec<u16>> = extra_headers.map(|h| h.encode_utf16().collect());
        unsafe {
            WinHttpSendRequest(
                req.0,
                headers_w.as_deref(),
                None,
                0,
                0,
                0,
            )
            .map_err(|e| AppError::platform(format!("无法连接 GitHub，请检查网络或代理设置（{e}）。")))?;
            WinHttpReceiveResponse(req.0, std::ptr::null_mut())
                .map_err(|e| AppError::platform(format!("接收服务器响应失败（{e}）。")))?;
        }

        let mut status_code: u32 = 0;
        let mut status_size: u32 = std::mem::size_of::<u32>() as u32;
        unsafe {
            WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                PCWSTR::null(),
                Some(&mut status_code as *mut u32 as *mut c_void),
                &mut status_size,
                std::ptr::null_mut(),
            )
            .map_err(|e| AppError::platform(format!("读取 HTTP 状态码失败：{e}")))?;
        }

        let mut cl_buf: u32 = 0;
        let mut cl_size: u32 = std::mem::size_of::<u32>() as u32;
        let content_length = unsafe {
            if WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
                PCWSTR::null(),
                Some(&mut cl_buf as *mut u32 as *mut c_void),
                &mut cl_size,
                std::ptr::null_mut(),
            )
            .is_ok()
                && cl_buf > 0
            {
                Some(cl_buf as i64)
            } else {
                None
            }
        };

        Ok((session, conn, req, status_code, content_length))
    }

    pub fn http_get_bytes(url: &str, accept_header: &str, timeout_ms: i32) -> Result<(u32, Vec<u8>), AppError> {
        let headers = format!("Accept: {accept_header}\r\n");
        let (_session, _conn, req, status_code, _) = send_get_request(url, Some(&headers), timeout_ms)?;

        let mut body = Vec::new();
        loop {
            let mut avail: u32 = 0;
            unsafe {
                WinHttpQueryDataAvailable(req.0, &mut avail)
                    .map_err(|e| AppError::platform(format!("读取响应长度失败：{e}")))?;
            }
            if avail == 0 {
                break;
            }
            let to_read = avail.min(64 * 1024);
            let mut chunk = vec![0u8; to_read as usize];
            let mut read: u32 = 0;
            unsafe {
                WinHttpReadData(
                    req.0,
                    chunk.as_mut_ptr() as *mut c_void,
                    to_read,
                    &mut read,
                )
                .map_err(|e| AppError::platform(format!("读取响应体失败：{e}")))?;
            }
            if read == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..read as usize]);
        }

        Ok((status_code, body))
    }

    pub fn http_download_to_writer<W: Write, F: FnMut(i64, Option<i64>)>(
        url: &str,
        timeout_ms: i32,
        cancel_flag: &Arc<AtomicBool>,
        mut writer: W,
        mut on_progress: F,
    ) -> Result<(bool, i64, Option<i64>), AppError> {
        let (_session, _conn, req, status_code, total_bytes) =
            send_get_request(url, None, timeout_ms)?;
        if !(200..300).contains(&status_code) {
            return Err(AppError::platform(format!(
                "下载安装包失败：HTTP {status_code}"
            )));
        }

        let mut downloaded: i64 = 0;
        let mut last_emit = Instant::now();
        on_progress(0, total_bytes);

        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok((true, downloaded, total_bytes));
            }
            let mut avail: u32 = 0;
            unsafe {
                WinHttpQueryDataAvailable(req.0, &mut avail)
                    .map_err(|e| AppError::platform(format!("下载数据流中断：{e}")))?;
            }
            if avail == 0 {
                break;
            }
            let to_read = avail.min(64 * 1024);
            let mut chunk = vec![0u8; to_read as usize];
            let mut read: u32 = 0;
            unsafe {
                WinHttpReadData(
                    req.0,
                    chunk.as_mut_ptr() as *mut c_void,
                    to_read,
                    &mut read,
                )
                .map_err(|e| AppError::platform(format!("下载数据流中断：{e}")))?;
            }
            if read == 0 {
                break;
            }
            writer
                .write_all(&chunk[..read as usize])
                .map_err(|e| AppError::platform(format!("写入下载文件失败：{e}")))?;
            downloaded = downloaded.saturating_add(read as i64);

            if last_emit.elapsed() >= Duration::from_millis(120) {
                on_progress(downloaded, total_bytes);
                last_emit = Instant::now();
            }
        }

        writer
            .flush()
            .map_err(|e| AppError::platform(format!("刷新下载文件失败：{e}")))?;
        Ok((cancel_flag.load(Ordering::SeqCst), downloaded, total_bytes))
    }
}

pub async fn check_for_updates() -> UpdateCheckResult {
    let checked_at = now_ms();
    #[cfg(windows)]
    {
        let res = tauri::async_runtime::spawn_blocking(move || {
            winhttp_impl::http_get_bytes(
                GITHUB_RELEASES_API_URL,
                "application/vnd.github+json",
                15_000,
            )
        })
        .await;

        let (status_code, body) = match res {
            Ok(Ok(pair)) => pair,
            Ok(Err(e)) => {
                return UpdateCheckResult {
                    status: UpdateCheckStatus::Error,
                    current_version: APP_VERSION.to_string(),
                    channel: "github".to_string(),
                    repo_url: Some(GITHUB_REPO_URL.to_string()),
                    latest_version: None,
                    download_url: None,
                    release_url: Some(GITHUB_RELEASES_PAGE_URL.to_string()),
                    release_notes: None,
                    asset_name: None,
                    asset_size: None,
                    message: e.to_string(),
                    checked_at,
                };
            }
            Err(e) => {
                return UpdateCheckResult {
                    status: UpdateCheckStatus::Error,
                    current_version: APP_VERSION.to_string(),
                    channel: "github".to_string(),
                    repo_url: Some(GITHUB_REPO_URL.to_string()),
                    latest_version: None,
                    download_url: None,
                    release_url: Some(GITHUB_RELEASES_PAGE_URL.to_string()),
                    release_notes: None,
                    asset_name: None,
                    asset_size: None,
                    message: format!("更新检测任务异常中断：{e}"),
                    checked_at,
                };
            }
        };

        if !(200..300).contains(&status_code) {
            let hint = if status_code == 403 || status_code == 429 {
                "请求触发 GitHub API 速率限制，请稍后重试或前往 Release 页面手动下载。"
            } else if status_code == 404 {
                "未找到仓库 Release 信息，请前往 GitHub 仓库查看。"
            } else {
                "GitHub API 返回异常状态，请稍后重试。"
            };
            return UpdateCheckResult {
                status: UpdateCheckStatus::Error,
                current_version: APP_VERSION.to_string(),
                channel: "github".to_string(),
                repo_url: Some(GITHUB_REPO_URL.to_string()),
                latest_version: None,
                download_url: None,
                release_url: Some(GITHUB_RELEASES_PAGE_URL.to_string()),
                release_notes: None,
                asset_name: None,
                asset_size: None,
                message: format!("{hint}（HTTP {status_code}）"),
                checked_at,
            };
        }

        match serde_json::from_slice::<Vec<GithubRelease>>(&body) {
            Ok(releases) => select_latest_release(&releases, APP_VERSION, checked_at),
            Err(e) => UpdateCheckResult {
                status: UpdateCheckStatus::Error,
                current_version: APP_VERSION.to_string(),
                channel: "github".to_string(),
                repo_url: Some(GITHUB_REPO_URL.to_string()),
                latest_version: None,
                download_url: None,
                release_url: Some(GITHUB_RELEASES_PAGE_URL.to_string()),
                release_notes: None,
                asset_name: None,
                asset_size: None,
                message: format!("解析 GitHub 发布信息失败：{e}"),
                checked_at,
            },
        }
    }

    #[cfg(not(windows))]
    {
        UpdateCheckResult {
            status: UpdateCheckStatus::Error,
            current_version: APP_VERSION.to_string(),
            channel: "github".to_string(),
            repo_url: Some(GITHUB_REPO_URL.to_string()),
            latest_version: None,
            download_url: None,
            release_url: Some(GITHUB_RELEASES_PAGE_URL.to_string()),
            release_notes: None,
            asset_name: None,
            asset_size: None,
            message: "当前平台暂不支持自动检测更新。".to_string(),
            checked_at,
        }
    }
}

pub async fn download_update(
    app: &AppHandle,
    cancel_flag: &Arc<AtomicBool>,
    download_url: &str,
    asset_name: &str,
) -> Result<UpdateDownloadResult, AppError> {
    if !is_allowed_github_download_url(download_url) {
        return Err(AppError::validation(
            "仅允许从 GitHub 官方 HTTPS 域名下载更新安装包。",
        ));
    }

    cancel_flag.store(false, Ordering::SeqCst);

    let dir = updates_temp_dir();
    fs::create_dir_all(&dir)
        .map_err(|e| AppError::platform(format!("创建更新临时目录失败: {e}")))?;
    let safe_name = sanitize_asset_name(asset_name);
    let final_path = dir.join(&safe_name);
    let part_path = dir.join(format!("{safe_name}.part"));
    let _ = fs::remove_file(&part_path);

    #[cfg(windows)]
    {
        let url_owned = download_url.trim().to_string();
        let part_owned = part_path.clone();
        let flag_owned = Arc::clone(cancel_flag);
        let app_owned = app.clone();

        let dl_res = tauri::async_runtime::spawn_blocking(move || -> Result<(bool, i64, Option<i64>), AppError> {
            let file = File::create(&part_owned)
                .map_err(|e| AppError::platform(format!("创建临时下载文件失败: {e}")))?;
            winhttp_impl::http_download_to_writer(
                &url_owned,
                300_000,
                &flag_owned,
                file,
                |downloaded, total| {
                    let pct = total.and_then(|t| {
                        if t > 0 {
                            Some(((downloaded as f64 / t as f64) * 100.0).clamp(0.0, 100.0))
                        } else {
                            None
                        }
                    });
                    emit_download_progress(
                        &app_owned,
                        UpdateDownloadProgressEvent {
                            downloaded_bytes: downloaded,
                            total_bytes: total,
                            percent: pct,
                            status: UpdateDownloadStatus::Downloading,
                            message: if downloaded == 0 {
                                Some("正在下载安装包…".to_string())
                            } else {
                                None
                            },
                        },
                    );
                },
            )
        })
        .await
        .map_err(|e| AppError::platform(format!("下载任务异常中断: {e}")))?;

        let (canceled, downloaded, total_bytes) = match dl_res {
            Ok(tuple) => tuple,
            Err(e) => {
                let _ = fs::remove_file(&part_path);
                emit_download_progress(
                    app,
                    UpdateDownloadProgressEvent {
                        downloaded_bytes: 0,
                        total_bytes: None,
                        percent: None,
                        status: UpdateDownloadStatus::Error,
                        message: Some(e.to_string()),
                    },
                );
                return Err(e);
            }
        };

        if canceled {
            let _ = fs::remove_file(&part_path);
            emit_download_progress(
                app,
                UpdateDownloadProgressEvent {
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: None,
                    status: UpdateDownloadStatus::Canceled,
                    message: Some("已取消下载。".to_string()),
                },
            );
            return Ok(UpdateDownloadResult {
                canceled: true,
                file_path: None,
                file_name: None,
                file_size: None,
            });
        }

        let size = match verify_mz_header(&part_path) {
            Ok(s) => s,
            Err(e) => {
                let _ = fs::remove_file(&part_path);
                emit_download_progress(
                    app,
                    UpdateDownloadProgressEvent {
                        downloaded_bytes: downloaded,
                        total_bytes,
                        percent: None,
                        status: UpdateDownloadStatus::Error,
                        message: Some(e.to_string()),
                    },
                );
                return Err(e);
            }
        };

        if final_path.exists() {
            let _ = fs::remove_file(&final_path);
        }
        fs::rename(&part_path, &final_path)
            .map_err(|e| AppError::platform(format!("保存更新安装包失败: {e}")))?;

        emit_download_progress(
            app,
            UpdateDownloadProgressEvent {
                downloaded_bytes: size.min(i64::MAX as u64) as i64,
                total_bytes: Some(size.min(i64::MAX as u64) as i64),
                percent: Some(100.0),
                status: UpdateDownloadStatus::Completed,
                message: Some("安装包下载完成，点击「立即安装」即可无损升级。".to_string()),
            },
        );

        Ok(UpdateDownloadResult {
            canceled: false,
            file_path: Some(final_path.to_string_lossy().to_string()),
            file_name: Some(safe_name),
            file_size: Some(size.min(i64::MAX as u64) as i64),
        })
    }

    #[cfg(not(windows))]
    {
        let _ = (final_path, part_path, safe_name);
        Err(AppError::platform("当前平台暂不支持应用内下载更新。"))
    }
}

pub fn cancel_update_download(cancel_flag: &Arc<AtomicBool>) {
    cancel_flag.store(true, Ordering::SeqCst);
    let dir = updates_temp_dir();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("part") {
                let _ = fs::remove_file(path);
            }
        }
    }
}

pub fn install_downloaded_update(
    app: &AppHandle,
    state: &AppState,
    installer_path: &str,
) -> Result<(), AppError> {
    let raw = Path::new(installer_path.trim());
    if !raw.is_file() {
        return Err(AppError::not_found("未找到已下载的安装包文件。"));
    }
    let canon_dir = fs::canonicalize(updates_temp_dir())
        .map_err(|_| AppError::validation("更新临时目录不存在。"))?;
    let canon_path = fs::canonicalize(raw)
        .map_err(|e| AppError::validation(format!("无法解析安装包路径: {e}")))?;
    if !canon_path.starts_with(&canon_dir) {
        return Err(AppError::validation("拒绝启动非更新目录中的安装程序。"));
    }
    let is_exe = canon_path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("exe"))
        .unwrap_or(false);
    if !is_exe {
        return Err(AppError::validation("安装包文件必须为 .exe 可执行文件。"));
    }
    let _ = verify_mz_header(&canon_path)?;

    Command::new(&canon_path)
        .spawn()
        .map_err(|e| AppError::platform(format!("启动安装程序失败: {e}")))?;

    state.checkpoint_and_close_store();
    app.exit(0);
    Ok(())
}

#[cfg(windows)]
pub fn open_external_url(url: &str) -> Result<(), AppError> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let trimmed = url.trim();
    if !is_allowed_external_url(trimmed) {
        return Err(AppError::validation("仅允许打开安全的 http/https 链接。"));
    }
    let wide: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();
    let res = unsafe {
        ShellExecuteW(
            HWND::default(),
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err(AppError::platform(format!(
            "无法调用系统默认浏览器打开链接（ShellExecuteW 返回 {}）。",
            res.0 as isize
        )));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn open_external_url(url: &str) -> Result<(), AppError> {
    if !is_allowed_external_url(url) {
        return Err(AppError::validation("仅允许打开安全的 http/https 链接。"));
    }
    Err(AppError::platform("当前平台暂不支持打开外部链接。"))
}

#[cfg(windows)]
pub fn reveal_file_in_explorer(file_path: &str) -> Result<(), AppError> {
    let trimmed = file_path.trim();
    let path = Path::new(trimmed);
    if !path.exists() {
        return Err(AppError::not_found("目标日志文件不存在。"));
    }
    Command::new("explorer.exe")
        .arg(format!("/select,{}", path.to_string_lossy()))
        .spawn()
        .map_err(|e| AppError::platform(format!("无法打开文件资源管理器: {e}")))?;
    Ok(())
}

#[cfg(not(windows))]
pub fn reveal_file_in_explorer(_file_path: &str) -> Result<(), AppError> {
    Err(AppError::platform("当前平台暂不支持定位文件。"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_release(tag: &str, draft: bool, assets: Vec<GithubReleaseAsset>) -> GithubRelease {
        GithubRelease {
            tag_name: tag.to_string(),
            name: String::new(),
            draft,
            prerelease: false,
            html_url: format!("https://github.com/cengjun6/DevMemo/releases/tag/{tag}"),
            body: Some(format!("Release notes for {tag}")),
            assets,
        }
    }

    #[test]
    fn select_latest_release_skips_draft_and_prefers_setup_exe() {
        let releases = vec![
            mk_release("v2.0.0", true, vec![]),
            mk_release(
                "v1.1.0-a",
                false,
                vec![GithubReleaseAsset {
                    name: "DevMemo_1.1.0-a_x64-setup.exe".into(),
                    browser_download_url: "https://github.com/cengjun6/DevMemo/releases/download/v1.1.0-a/DevMemo_1.1.0-a_x64-setup.exe".into(),
                    size: 4000,
                }],
            ),
            mk_release(
                "v1.2.0",
                false,
                vec![
                    GithubReleaseAsset {
                        name: "DevMemo.exe".into(),
                        browser_download_url: "https://github.com/cengjun6/DevMemo/releases/download/v1.2.0/DevMemo.exe".into(),
                        size: 5000,
                    },
                    GithubReleaseAsset {
                        name: "DevMemo_1.2.0_x64-setup.exe".into(),
                        browser_download_url: "https://github.com/cengjun6/DevMemo/releases/download/v1.2.0/DevMemo_1.2.0_x64-setup.exe".into(),
                        size: 4200,
                    },
                ],
            ),
        ];

        let res = select_latest_release(&releases, "version_1.1.0-b", 12345);
        assert_eq!(res.status, UpdateCheckStatus::Available);
        assert_eq!(res.latest_version.as_deref(), Some("v1.2.0"));
        assert_eq!(res.asset_name.as_deref(), Some("DevMemo_1.2.0_x64-setup.exe"));
        assert_eq!(res.asset_size, Some(4200));

        let up_to_date = select_latest_release(&releases, "version_1.2.0", 12345);
        assert_eq!(up_to_date.status, UpdateCheckStatus::UpToDate);
        assert!(up_to_date.download_url.is_none());
    }

    #[test]
    fn url_guards_and_https_parser_work() {
        let p = parse_https_url("https://api.github.com/repos/cengjun6/DevMemo/releases?per_page=15#frag").unwrap();
        assert_eq!(p.host, "api.github.com");
        assert_eq!(p.port, 443);
        assert_eq!(p.path_and_query, "/repos/cengjun6/DevMemo/releases?per_page=15");

        assert!(is_allowed_github_download_url(
            "https://github.com/cengjun6/DevMemo/releases/download/v1.2.0/setup.exe"
        ));
        assert!(is_allowed_github_download_url(
            "https://objects.githubusercontent.com/some/file.exe"
        ));
        assert!(!is_allowed_github_download_url("http://github.com/a.exe"));
        assert!(!is_allowed_github_download_url("https://evil-github.com/a.exe"));
        assert!(!is_allowed_github_download_url("https://evil.com/a.exe"));
        assert!(!is_allowed_github_download_url("https://github.com/a.exe\r\nfoo"));

        assert!(is_allowed_external_url("https://github.com/cengjun6/DevMemo/issues/new?title=a&body=b"));
        assert!(!is_allowed_external_url("javascript:alert(1)"));
        assert!(!is_allowed_external_url("https://github.com/\nfoo"));
    }

    #[test]
    fn sanitize_asset_name_strips_traversal_and_enforces_exe() {
        assert_eq!(sanitize_asset_name("..\\..\\bad file?.exe"), "badfile.exe");
        assert_eq!(sanitize_asset_name("DevMemo_1.2.0_x64-setup"), "DevMemo_1.2.0_x64-setup.exe");
    }
}
