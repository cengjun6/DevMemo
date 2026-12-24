use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::Local;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

use crate::core::models::{
    new_id, now_ms, DiagnosticLogEntryInput, DiagnosticLogReport, LogCollectionState,
    StoragePathsInfo, APP_VERSION, CURRENT_DB_SCHEMA_VERSION,
};
use crate::error::AppError;
use crate::platform::updater::GITHUB_REPO_URL;

pub const MAX_LOG_ENTRIES: usize = 5000;
const MAX_ISSUE_URL_LEN: usize = 5500;
const MAX_ENTRY_MESSAGE_CHARS: usize = 1000;

/// Redacts Windows user home paths such as `C:\Users\alice\...` or `c:/users/alice/...`
/// into `C:\Users\<USER>\...` so user account names are not leaked.
pub fn redact_sensitive_text(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;

    while i < chars.len() {
        let matched_prefix = if i + 9 <= chars.len() && chars[i].is_ascii_alphabetic() {
            let c1 = chars[i + 1];
            let sep1 = chars[i + 2];
            let word: String = chars[i + 3..i + 8].iter().collect();
            let sep2 = chars[i + 8];
            if c1 == ':'
                && (sep1 == '\\' || sep1 == '/')
                && word.eq_ignore_ascii_case("users")
                && (sep2 == '\\' || sep2 == '/')
            {
                Some((chars[i].to_ascii_uppercase(), sep1, sep2))
            } else {
                None
            }
        } else {
            None
        };

        if let Some((drive, sep1, sep2)) = matched_prefix {
            let name_start = i + 9;
            let mut name_end = name_start;
            while name_end < chars.len()
                && !matches!(
                    chars[name_end],
                    '\\' | '/' | '"' | '\'' | ' ' | '\t' | '\r' | '\n' | ',' | ';' | ')' | ']'
                )
            {
                name_end += 1;
            }
            if name_end > name_start {
                out.push(drive);
                out.push(':');
                out.push(sep1);
                out.push_str("Users");
                out.push(sep2);
                out.push_str("<USER>");
                i = name_end;
                continue;
            }
        }

        out.push(chars[i]);
        i += 1;
    }

    out
}

fn sanitize_single_line(raw: &str, max_chars: usize) -> String {
    let redacted = redact_sensitive_text(raw);
    let collapsed = redacted.replace('\r', " ").replace('\n', " | ");
    let trimmed = collapsed.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let mut s: String = trimmed.chars().take(max_chars).collect();
        s.push_str("…");
        s
    }
}

fn format_ts_local(ts_ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ts_ms)
        .map(|dt| {
            dt.with_timezone(&Local)
                .format("%Y-%m-%d %H:%M:%S%.3f")
                .to_string()
        })
        .unwrap_or_else(|| ts_ms.to_string())
}

fn format_entry_line(ts_ms: i64, level: &str, source: &str, message: &str) -> String {
    let safe_level = level.trim().to_ascii_uppercase();
    let safe_level = if safe_level.is_empty() { "INFO" } else { &safe_level };
    let safe_source = sanitize_single_line(source, 64);
    let safe_msg = sanitize_single_line(message, MAX_ENTRY_MESSAGE_CHARS);
    format!("[{}] [{}] [{}] {}", format_ts_local(ts_ms), safe_level, safe_source, safe_msg)
}

#[derive(Debug, Default)]
pub struct DiagnosticLogger {
    enabled: bool,
    session_id: Option<String>,
    started_at: Option<i64>,
    header_lines: Vec<String>,
    entries: VecDeque<String>,
    dropped_count: usize,
    last_report: Option<DiagnosticLogReport>,
}

impl DiagnosticLogger {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub fn state(&self) -> LogCollectionState {
        LogCollectionState {
            enabled: self.enabled,
            started_at: self.started_at,
            entry_count: (self.header_lines.len() + self.entries.len()) as i32,
            last_report: self.last_report.clone(),
        }
    }

    pub fn start(&mut self, paths: &StoragePathsInfo, settings_summary: &str) -> LogCollectionState {
        let now = now_ms();
        let session_id = new_id();
        let storage_mode = if paths.used_fallback {
            "fallback"
        } else {
            "portable"
        };

        self.header_lines = vec![
            format!("=== DevMemo Diagnostic Log Session ==="),
            format!("session_id: {session_id}"),
            format!("app_version: {APP_VERSION}"),
            format!("db_schema_version: {CURRENT_DB_SCHEMA_VERSION}"),
            format!("os_arch: {}/{}", std::env::consts::OS, std::env::consts::ARCH),
            format!("storage_mode: {storage_mode} (packaged={})", paths.is_packaged),
            format!("data_dir: {}", redact_sensitive_text(&paths.data_dir)),
            format!("settings_summary: {}", sanitize_single_line(settings_summary, 240)),
            format!("started_at: {}", format_ts_local(now)),
            format!("=== Events ==="),
        ];
        self.entries.clear();
        self.dropped_count = 0;
        self.session_id = Some(session_id);
        self.started_at = Some(now);
        self.enabled = true;

        self.entries.push_back(format_entry_line(
            now,
            "INFO",
            "diagnostics",
            "日志收集已开启",
        ));
        self.state()
    }

    pub fn record(&mut self, level: &str, source: &str, message: &str, ts_ms: Option<i64>) {
        if !self.enabled {
            return;
        }
        let line = format_entry_line(ts_ms.unwrap_or_else(now_ms), level, source, message);
        let max_events = MAX_LOG_ENTRIES.saturating_sub(self.header_lines.len());
        if self.entries.len() >= max_events {
            self.entries.pop_front();
            self.dropped_count = self.dropped_count.saturating_add(1);
        }
        self.entries.push_back(line);
    }

    pub fn append_batch(&mut self, items: &[DiagnosticLogEntryInput]) -> LogCollectionState {
        if self.enabled {
            for item in items {
                self.record(&item.level, &item.source, &item.message, item.timestamp);
            }
        }
        self.state()
    }

    pub fn stop(
        &mut self,
        primary_logs_dir: &Path,
        fallback_logs_dir: &Path,
    ) -> Result<DiagnosticLogReport, AppError> {
        let ended_at = now_ms();
        let started_at = self.started_at.unwrap_or(ended_at);
        let session_id = self.session_id.clone().unwrap_or_else(new_id);

        if self.enabled {
            self.record("INFO", "diagnostics", "日志收集已停止并生成报告", Some(ended_at));
        }
        self.enabled = false;

        let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
        let file_name = format!("devmemo-diagnostic-{stamp}.log");

        let mut content = String::new();
        for line in &self.header_lines {
            content.push_str(line);
            content.push('\n');
        }
        if self.dropped_count > 0 {
            content.push_str(&format!(
                "[TRUNCATED] 已超出单次 {MAX_LOG_ENTRIES} 条上限，丢弃最早 {} 条事件\n",
                self.dropped_count
            ));
        }
        for line in &self.entries {
            content.push_str(line);
            content.push('\n');
        }
        content.push_str(&format!("ended_at: {}\n", format_ts_local(ended_at)));

        let saved_path = write_log_file_with_fallback(
            primary_logs_dir,
            fallback_logs_dir,
            &file_name,
            content.as_bytes(),
        )?;

        let entry_count = (self.header_lines.len() + self.entries.len()) as i32;
        let warn_error_lines: Vec<String> = self
            .entries
            .iter()
            .filter(|l| l.contains("[ERROR]") || l.contains("[WARN]"))
            .cloned()
            .collect();
        let error_count = self.entries.iter().filter(|l| l.contains("[ERROR]")).count();
        let warn_count = self.entries.iter().filter(|l| l.contains("[WARN]")).count();

        let tail_highlights: Vec<String> = warn_error_lines
            .iter()
            .rev()
            .take(5)
            .cloned()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();

        let summary_preview = if tail_highlights.is_empty() {
            format!("共记录 {entry_count} 条日志（无 WARN/ERROR 条目）。")
        } else {
            format!(
                "共记录 {entry_count} 条日志（ERROR: {error_count}，WARN: {warn_count}）：\n{}",
                tail_highlights.join("\n")
            )
        };

        let issue_url = build_github_issue_url(
            started_at,
            ended_at,
            entry_count,
            error_count,
            warn_count,
            &tail_highlights,
            &file_name,
        );

        let report = DiagnosticLogReport {
            session_id,
            started_at,
            ended_at,
            entry_count,
            file_path: saved_path.to_string_lossy().to_string(),
            file_name,
            summary_preview,
            issue_url,
        };
        self.last_report = Some(report.clone());
        Ok(report)
    }

    pub fn last_report(&self) -> Option<DiagnosticLogReport> {
        self.last_report.clone()
    }
}

pub fn primary_logs_dir(paths: &StoragePathsInfo) -> PathBuf {
    Path::new(&paths.data_dir)
        .parent()
        .map(|p| p.join("logs"))
        .unwrap_or_else(|| Path::new(&paths.data_dir).join("logs"))
}

pub fn fallback_logs_dir() -> PathBuf {
    std::env::temp_dir().join("DevMemo-Logs")
}

fn write_log_file_with_fallback(
    primary_dir: &Path,
    fallback_dir: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<PathBuf, AppError> {
    if fs::create_dir_all(primary_dir).is_ok() {
        let candidate = primary_dir.join(file_name);
        if fs::write(&candidate, bytes).is_ok() {
            return Ok(candidate);
        }
    }
    fs::create_dir_all(fallback_dir)
        .map_err(|e| AppError::storage(format!("无法创建诊断日志目录: {e}")))?;
    let candidate = fallback_dir.join(file_name);
    fs::write(&candidate, bytes)
        .map_err(|e| AppError::storage(format!("无法写入诊断日志文件: {e}")))?;
    Ok(candidate)
}

pub fn build_github_issue_url(
    started_at: i64,
    ended_at: i64,
    entry_count: i32,
    error_count: usize,
    warn_count: usize,
    highlights: &[String],
    file_name: &str,
) -> String {
    let title = format!("[问题反馈] DevMemo {APP_VERSION} 诊断日志");
    let encoded_title = utf8_percent_encode(&title, NON_ALPHANUMERIC).to_string();
    let base = format!("{GITHUB_REPO_URL}/issues/new?title={encoded_title}&body=");

    let highlights_block = if highlights.is_empty() {
        "（本次采集期间未捕获到 WARN/ERROR 日志）".to_string()
    } else {
        highlights.join("\n")
    };

    let mut body = format!(
        "### 环境与日志信息\n\
        - 版本：{APP_VERSION} (schema v{CURRENT_DB_SCHEMA_VERSION})\n\
        - 系统：{}/{}\n\
        - 采集时段：{} ~ {}\n\
        - 日志统计：{entry_count} 条（ERROR: {error_count}，WARN: {warn_count}）\n\
        - 完整日志文件：`{file_name}`（可直接将本地完整 `.log` 文件拖入此文本框上传）\n\n\
        ### 关键 WARN/ERROR 摘要\n\
        ```\n{highlights_block}\n```\n\n\
        ### 复现步骤\n\
        1. \n2. \n3. \n\n\
        ### 期望结果 / 实际结果\n\
        - ",
        std::env::consts::OS,
        std::env::consts::ARCH,
        format_ts_local(started_at),
        format_ts_local(ended_at),
    );

    let mut url = format!(
        "{base}{}",
        utf8_percent_encode(&body, NON_ALPHANUMERIC)
    );
    while url.len() > MAX_ISSUE_URL_LEN && !body.is_empty() {
        let new_len = (body.chars().count() as f64 * 0.75) as usize;
        body = body.chars().take(new_len.max(0)).collect();
        body.push_str("\n…（摘要已按 URL 长度上限截断，请上传完整 .log 文件）");
        url = format!(
            "{base}{}",
            utf8_percent_encode(&body, NON_ALPHANUMERIC)
        );
        if new_len == 0 {
            break;
        }
    }
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_windows_user_paths_preserving_rest() {
        let raw = r#"Failed reading C:\Users\ZhangSan\AppData\Local\DevMemo\devmemo.db and d:/users/bob/doc.txt"#;
        let out = redact_sensitive_text(raw);
        assert!(!out.contains("ZhangSan"));
        assert!(!out.contains("bob"));
        assert!(out.contains(r"C:\Users\<USER>\AppData\Local\DevMemo\devmemo.db"));
        assert!(out.contains("D:/Users/<USER>/doc.txt"));
    }

    #[test]
    fn logger_caps_entries_keeping_header_and_writes_report() {
        let tmp = tempfile::tempdir().unwrap();
        let primary = tmp.path().join("logs");
        let fallback = tmp.path().join("fallback");
        let paths = StoragePathsInfo {
            data_dir: r"C:\Users\alice\DevMemo\data".into(),
            db_path: r"C:\Users\alice\DevMemo\data\devmemo.db".into(),
            attachments_dir: r"C:\Users\alice\DevMemo\data\attachments".into(),
            is_packaged: false,
            used_fallback: false,
        };

        let mut logger = DiagnosticLogger::new();
        logger.start(&paths, "theme=light,font=medium");
        for i in 0..(MAX_LOG_ENTRIES + 50) {
            logger.record(
                if i % 1000 == 0 { "ERROR" } else { "INFO" },
                "test",
                &format!("msg {i} C:\\Users\\alice\\secret.png"),
                None,
            );
        }
        let report = logger.stop(&primary, &fallback).unwrap();
        assert!(report.entry_count <= MAX_LOG_ENTRIES as i32);
        assert!(report.issue_url.starts_with("https://github.com/cengjun6/DevMemo/issues/new?"));
        assert!(report.issue_url.len() <= MAX_ISSUE_URL_LEN);

        let content = fs::read_to_string(&report.file_path).unwrap();
        assert!(content.contains("=== DevMemo Diagnostic Log Session ==="));
        assert!(content.contains("[TRUNCATED]"));
        assert!(!content.contains("alice"));
        assert!(content.contains("<USER>"));
    }

    #[test]
    fn issue_url_respects_max_length_with_huge_highlights() {
        let huge = vec!["[ERROR] ".to_string() + &"很长的中文错误详情".repeat(300); 5];
        let url = build_github_issue_url(1000, 2000, 50, 5, 0, &huge, "test.log");
        assert!(url.starts_with("https://github.com/cengjun6/DevMemo/issues/new?"));
        assert!(url.len() <= MAX_ISSUE_URL_LEN);
    }
}
