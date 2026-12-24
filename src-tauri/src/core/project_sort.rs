use std::cmp::Ordering;

use pinyin::ToPinyin;

use crate::core::models::{Project, ProjectSortBy, SortOrder};

#[derive(Debug, PartialEq, Eq)]
enum Token {
    Number(u128, usize), // (numeric value, raw digit length for tie-breaking)
    Text(String),
}

fn tokenize_natural(s: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let mut chars = s.chars().peekable();

    while let Some(&ch) = chars.peek() {
        if ch.is_ascii_digit() {
            let mut num: u128 = 0;
            let mut len = 0usize;
            while let Some(&d) = chars.peek() {
                if d.is_ascii_digit() {
                    num = num.saturating_mul(10).saturating_add((d as u8 - b'0') as u128);
                    len += 1;
                    chars.next();
                } else {
                    break;
                }
            }
            tokens.push(Token::Number(num, len));
        } else {
            let mut text = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_ascii_digit() {
                    break;
                }
                text.push(c);
                chars.next();
            }
            tokens.push(Token::Text(text));
        }
    }

    tokens
}

fn to_pinyin_sort_key(s: &str) -> String {
    let mut key = String::with_capacity(s.len() * 2);
    for ch in s.chars() {
        if let Some(py) = ch.to_pinyin() {
            key.push_str(py.plain());
        } else {
            for lc in ch.to_lowercase() {
                key.push(lc);
            }
        }
    }
    key
}

/// Natural Chinese-pinyin-aware string comparison matching JS `localeCompare('zh-CN', { numeric: true, sensitivity: 'base' })`.
pub fn compare_zh_natural(a: &str, b: &str) -> Ordering {
    let ta = tokenize_natural(a);
    let tb = tokenize_natural(b);

    for (seg_a, seg_b) in ta.iter().zip(tb.iter()) {
        let ord = match (seg_a, seg_b) {
            (Token::Number(na, _), Token::Number(nb, _)) => na.cmp(nb),
            (Token::Text(sa), Token::Text(sb)) => {
                let ka = to_pinyin_sort_key(sa);
                let kb = to_pinyin_sort_key(sb);
                ka.cmp(&kb)
            }
            (Token::Number(_, _), Token::Text(_)) => Ordering::Less,
            (Token::Text(_), Token::Number(_, _)) => Ordering::Greater,
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }

    match ta.len().cmp(&tb.len()) {
        Ordering::Equal => {
            // Deterministic tie-breaker on exact pinyin key then raw characters
            let ka = to_pinyin_sort_key(a);
            let kb = to_pinyin_sort_key(b);
            ka.cmp(&kb).then_with(|| a.cmp(b))
        }
        other => other,
    }
}

pub fn compare_projects(a: &Project, b: &Project, sort_by: ProjectSortBy, sort_order: SortOrder) -> Ordering {
    // 1. Pinned projects always stay above unpinned projects regardless of sort mode or direction
    if a.is_pinned != b.is_pinned {
        return if a.is_pinned {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }

    // 2. Pinned projects ALWAYS sort by pinned_at ASC (earliest pinned first),
    // regardless of sort_by or sort_order. Missing pinned_at goes last.
    if a.is_pinned && b.is_pinned {
        let pa = a.pinned_at.unwrap_or(i64::MAX);
        let pb = b.pinned_at.unwrap_or(i64::MAX);
        return pa
            .cmp(&pb)
            .then_with(|| a.created_at.cmp(&b.created_at))
            .then_with(|| a.id.cmp(&b.id));
    }

    // 3. Manual drag order inside the unpinned group
    if sort_by == ProjectSortBy::Manual {
        return a
            .manual_order
            .cmp(&b.manual_order)
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.id.cmp(&b.id));
    }

    // 4. Standard field-based sort inside the unpinned group
    let field_cmp = match sort_by {
        ProjectSortBy::Title => compare_zh_natural(&a.title, &b.title),
        ProjectSortBy::UpdatedAt => a.updated_at.cmp(&b.updated_at),
        ProjectSortBy::CreatedAt => a.created_at.cmp(&b.created_at),
        ProjectSortBy::Manual => Ordering::Equal,
    };

    if field_cmp != Ordering::Equal {
        return match sort_order {
            SortOrder::Asc => field_cmp,
            SortOrder::Desc => field_cmp.reverse(),
        };
    }

    compare_zh_natural(&a.title, &b.title).then_with(|| a.id.cmp(&b.id))
}

pub fn sort_projects_by<T, F>(items: &mut [T], sort_by: ProjectSortBy, sort_order: SortOrder, project_of: F)
where
    F: Fn(&T) -> &Project,
{
    items.sort_by(|a, b| compare_projects(project_of(a), project_of(b), sort_by, sort_order));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::{ProjectMode, SyncStatus, WorkspaceTab};

    fn make_project(
        id: &str,
        title: &str,
        is_pinned: bool,
        pinned_at: Option<i64>,
        manual_order: i32,
        created_at: i64,
        updated_at: i64,
    ) -> Project {
        Project {
            id: id.to_string(),
            title: title.to_string(),
            description: String::new(),
            mode: ProjectMode::Todo,
            last_tab: WorkspaceTab::Todo,
            is_pinned,
            pinned_at,
            manual_order,
            created_at,
            updated_at,
            deleted_at: None,
            sync_version: 0,
            sync_status: SyncStatus::Local,
        }
    }

    #[test]
    fn zh_natural_compare_pinyin_and_numbers() {
        assert_eq!(compare_zh_natural("项目2", "项目10"), Ordering::Less);
        assert_eq!(compare_zh_natural("北京", "上海"), Ordering::Less); // beijing < shanghai
        assert_eq!(compare_zh_natural("alpha", "Beta"), Ordering::Less);
        assert_eq!(compare_zh_natural("版本1.2", "版本1.10"), Ordering::Less);
        assert_eq!(compare_zh_natural("A", "a"), Ordering::Equal.then(Ordering::Less));
    }

    #[test]
    fn pinned_always_first_and_manual_sort() {
        let mut projects = vec![
            make_project("a", "项目10", false, None, 0, 100, 100),
            make_project("b", "项目2", false, None, 1, 200, 200),
            make_project("c", "上海", true, Some(50), 5, 10, 10),
            make_project("d", "北京", true, Some(80), 2, 5, 5),
        ];

        // Pinned always sort by pinned_at ASC (c=50 before d=80) across ALL sort modes
        sort_projects_by(&mut projects, ProjectSortBy::Manual, SortOrder::Desc, |p| p);
        let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "d", "a", "b"]);

        sort_projects_by(&mut projects, ProjectSortBy::Title, SortOrder::Asc, |p| p);
        let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "d", "b", "a"]); // pinned: c(50) < d(80); unpinned: 项目2 < 项目10

        sort_projects_by(&mut projects, ProjectSortBy::CreatedAt, SortOrder::Desc, |p| p);
        let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "d", "b", "a"]);

        sort_projects_by(&mut projects, ProjectSortBy::UpdatedAt, SortOrder::Asc, |p| p);
        let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "d", "a", "b"]);
    }

    #[test]
    fn pinned_tie_break_and_missing_pinned_at() {
        let mut projects = vec![
            make_project("p_none", "无时间戳", true, None, 0, 1, 1),
            make_project("p_t2_b", "同时间B", true, Some(200), 1, 20, 20),
            make_project("p_t2_a", "同时间A", true, Some(200), 2, 10, 10),
            make_project("p_t1", "最先置顶", true, Some(100), 3, 50, 50),
        ];
        sort_projects_by(&mut projects, ProjectSortBy::Title, SortOrder::Desc, |p| p);
        let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec!["p_t1", "p_t2_a", "p_t2_b", "p_none"]);
    }
}
