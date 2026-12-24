use std::cmp::Ordering;

use crate::core::models::{APP_VERSION, CURRENT_DB_SCHEMA_VERSION};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedAppVersion {
    pub raw: String,
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub prerelease: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataCompatibilityResult {
    pub compatible: bool,
    pub reason: Option<String>,
}

/// Parses strings like `"version_1.1.0-a"`, `"v1.0.0"`, `"2.0.0-beta.1"`.
pub fn parse_app_version(raw: &str) -> Option<ParsedAppVersion> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let rest = if trimmed.len() >= 8 && trimmed[..8].eq_ignore_ascii_case("version_") {
        &trimmed[8..]
    } else if trimmed.len() >= 1 && trimmed[..1].eq_ignore_ascii_case("v") {
        &trimmed[1..]
    } else {
        trimmed
    };

    let (core, prerelease) = match rest.split_once('-') {
        Some((c, pre)) => {
            if pre.is_empty()
                || !pre
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
            {
                return None;
            }
            (c, Some(pre.to_string()))
        }
        None => (rest, None),
    };

    let mut parts = core.split('.');
    let major_s = parts.next()?;
    let minor_s = parts.next()?;
    let patch_s = parts.next()?;
    if parts.next().is_some() {
        return None;
    }

    if !is_ascii_digits(major_s) || !is_ascii_digits(minor_s) || !is_ascii_digits(patch_s) {
        return None;
    }

    let major = major_s.parse::<u64>().ok()?;
    let minor = minor_s.parse::<u64>().ok()?;
    let patch = patch_s.parse::<u64>().ok()?;

    Some(ParsedAppVersion {
        raw: trimmed.to_string(),
        major,
        minor,
        patch,
        prerelease,
    })
}

fn is_ascii_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

fn compare_prerelease_segments(a: &str, b: &str) -> Ordering {
    let seg_a: Vec<&str> = a.split('.').collect();
    let seg_b: Vec<&str> = b.split('.').collect();
    let max_len = seg_a.len().max(seg_b.len());

    for i in 0..max_len {
        let part_a = seg_a.get(i).copied();
        let part_b = seg_b.get(i).copied();
        match (part_a, part_b) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(pa), Some(pb)) => {
                let num_a = is_ascii_digits(pa);
                let num_b = is_ascii_digits(pb);
                if num_a && num_b {
                    let na = pa.parse::<u64>().unwrap_or(0);
                    let nb = pb.parse::<u64>().unwrap_or(0);
                    match na.cmp(&nb) {
                        Ordering::Equal => continue,
                        other => return other,
                    }
                }
                if num_a && !num_b {
                    return Ordering::Less;
                }
                if !num_a && num_b {
                    return Ordering::Greater;
                }
                let la = pa.to_ascii_lowercase();
                let lb = pb.to_ascii_lowercase();
                match la.cmp(&lb) {
                    Ordering::Equal => continue,
                    other => return other,
                }
            }
        }
    }

    Ordering::Equal
}

pub fn compare_app_version(a: &str, b: &str) -> Option<Ordering> {
    let pa = parse_app_version(a)?;
    let pb = parse_app_version(b)?;

    let core_cmp = (pa.major, pa.minor, pa.patch).cmp(&(pb.major, pb.minor, pb.patch));
    if core_cmp != Ordering::Equal {
        return Some(core_cmp);
    }

    match (pa.prerelease.as_deref(), pb.prerelease.as_deref()) {
        (None, None) => Some(Ordering::Equal),
        (None, Some(_)) => Some(Ordering::Greater),
        (Some(_), None) => Some(Ordering::Less),
        (Some(pre_a), Some(pre_b)) => Some(compare_prerelease_segments(pre_a, pre_b)),
    }
}

/// Unidirectional compatibility guard:
/// Newer versions are compatible with older data, while older versions reject newer data.
pub fn check_data_compatibility(
    data_schema_version: i32,
    data_app_version: Option<&str>,
    current_schema_version: i32,
    current_app_version: &str,
) -> DataCompatibilityResult {
    let normalized_schema = data_schema_version.max(0);

    if normalized_schema > current_schema_version {
        let label = data_app_version
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("schema v{normalized_schema}"));
        return DataCompatibilityResult {
            compatible: false,
            reason: Some(format!(
                "数据版本（{label}，schema v{normalized_schema}）高于当前程序支持的版本（{current_app_version}，schema v{current_schema_version}）。旧版不兼容新版数据。"
            )),
        };
    }

    if let Some(raw_ver) = data_app_version.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(Ordering::Greater) = compare_app_version(raw_ver, current_app_version) {
            return DataCompatibilityResult {
                compatible: false,
                reason: Some(format!(
                    "数据由更高版本（{raw_ver}）写入，当前程序版本为 {current_app_version}。旧版不兼容新版数据。"
                )),
            };
        }
    }

    DataCompatibilityResult {
        compatible: true,
        reason: None,
    }
}

pub fn check_current_compatibility(
    data_schema_version: i32,
    data_app_version: Option<&str>,
) -> DataCompatibilityResult {
    check_data_compatibility(
        data_schema_version,
        data_app_version,
        CURRENT_DB_SCHEMA_VERSION,
        APP_VERSION,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_valid_and_invalid_versions() {
        let v = parse_app_version("version_1.1.0-a").unwrap();
        assert_eq!(v.major, 1);
        assert_eq!(v.minor, 1);
        assert_eq!(v.patch, 0);
        assert_eq!(v.prerelease.as_deref(), Some("a"));

        let v2 = parse_app_version("V2.3.4").unwrap();
        assert_eq!((v2.major, v2.minor, v2.patch), (2, 3, 4));
        assert_eq!(v2.prerelease, None);

        let v3 = parse_app_version("1.0.0-beta.2").unwrap();
        assert_eq!(v3.prerelease.as_deref(), Some("beta.2"));

        assert!(parse_app_version("").is_none());
        assert!(parse_app_version("1.0").is_none());
        assert!(parse_app_version("abc").is_none());
        assert!(parse_app_version("1.0.0-").is_none());
        assert!(parse_app_version("1.0.0-bad!").is_none());
    }

    #[test]
    fn compare_prerelease_and_ordering() {
        assert_eq!(
            compare_app_version("version_1.0.0-a", "version_1.0.0"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_app_version("version_1.0.0", "version_1.1.0-a"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_app_version("version_1.1.0-a", "version_1.1.0"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_app_version("1.1.0-a", "1.1.0-b"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_app_version("1.1.0-2", "1.1.0-10"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_app_version("1.1.0-1", "1.1.0-alpha"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_app_version("version_1.1.0-A", "1.1.0-a"),
            Some(Ordering::Equal)
        );
        assert_eq!(
            compare_app_version("version_2.0.0-a", "version_1.1.0-a"),
            Some(Ordering::Greater)
        );
    }

    #[test]
    fn compatibility_guard_blocks_downgrade() {
        assert!(check_current_compatibility(2, Some("version_1.0.0-a")).compatible);
        assert!(check_current_compatibility(1, Some("version_0.0.1-c")).compatible);
        assert!(check_current_compatibility(2, Some("version_1.1.0-a")).compatible);
        assert!(check_current_compatibility(2, None).compatible);

        let higher_schema = check_current_compatibility(3, Some("version_1.1.0-a"));
        assert!(!higher_schema.compatible);
        assert!(higher_schema.reason.unwrap().contains("schema v3"));

        let higher_app = check_current_compatibility(2, Some("version_1.2.0-a"));
        assert!(!higher_app.compatible);
        assert!(higher_app.reason.unwrap().contains("version_1.2.0-a"));

        let higher_release = check_current_compatibility(2, Some("version_1.1.0"));
        assert!(!higher_release.compatible);
    }
}
