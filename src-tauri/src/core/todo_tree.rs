use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use crate::core::models::{
    GroupedTodoTree, SortOrder, TodoAttachment, TodoItem, TodoTreeNode, MAX_TODO_DEPTH,
};
use crate::error::AppError;

pub fn compute_child_depth(parent_depth: Option<i32>) -> Result<i32, AppError> {
    match parent_depth {
        None => Ok(1),
        Some(d) if d < 1 => Err(AppError::validation(format!("无效的父级待办深度: {d}"))),
        Some(d) if d >= MAX_TODO_DEPTH => Err(AppError::validation(format!(
            "待办层级不能超过 {MAX_TODO_DEPTH} 级（MAX_TODO_DEPTH={MAX_TODO_DEPTH}）。"
        ))),
        Some(d) => Ok(d + 1),
    }
}

fn compare_by_created_at(a: &TodoItem, b: &TodoItem, order: SortOrder) -> Ordering {
    let cmp = a.created_at.cmp(&b.created_at);
    if cmp != Ordering::Equal {
        return match order {
            SortOrder::Asc => cmp,
            SortOrder::Desc => cmp.reverse(),
        };
    }
    a.id.cmp(&b.id)
}

pub fn build_todo_tree(
    items: &[TodoItem],
    attachments: &[TodoAttachment],
    incomplete_sort: SortOrder,
    completed_sort: SortOrder,
) -> GroupedTodoTree {
    let active_items: Vec<&TodoItem> = items.iter().filter(|i| i.deleted_at.is_none()).collect();
    let active_attachments: Vec<&TodoAttachment> =
        attachments.iter().filter(|a| a.deleted_at.is_none()).collect();

    let mut attachments_by_todo: HashMap<&str, Vec<TodoAttachment>> = HashMap::new();
    for att in active_attachments {
        attachments_by_todo
            .entry(att.todo_id.as_str())
            .or_default()
            .push(att.clone());
    }
    for list in attachments_by_todo.values_mut() {
        list.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
    }

    let mut children_by_parent: HashMap<&str, Vec<&TodoItem>> = HashMap::new();
    let mut roots: Vec<&TodoItem> = Vec::new();

    for item in &active_items {
        if item.depth == 1 || item.parent_id.is_none() {
            roots.push(*item);
        } else if let Some(parent_id) = item.parent_id.as_deref() {
            children_by_parent
                .entry(parent_id)
                .or_default()
                .push(*item);
        }
    }

    fn build_node(
        item: &TodoItem,
        children_by_parent: &HashMap<&str, Vec<&TodoItem>>,
        attachments_by_todo: &HashMap<&str, Vec<TodoAttachment>>,
    ) -> TodoTreeNode {
        let mut raw_children = children_by_parent
            .get(item.id.as_str())
            .cloned()
            .unwrap_or_default();
        // Children (Level 2 / Level 3) always sort by created_at ASC for coherent timeline reading.
        raw_children.sort_by(|a, b| compare_by_created_at(a, b, SortOrder::Asc));

        let children: Vec<TodoTreeNode> = raw_children
            .into_iter()
            .map(|c| build_node(c, children_by_parent, attachments_by_todo))
            .collect();
        let all_children_completed =
            !children.is_empty() && children.iter().all(|c| c.todo.is_completed);

        TodoTreeNode {
            todo: item.clone(),
            children,
            attachments: attachments_by_todo
                .get(item.id.as_str())
                .cloned()
                .unwrap_or_default(),
            all_children_completed,
        }
    }

    let mut incomplete_roots: Vec<&TodoItem> =
        roots.iter().copied().filter(|i| !i.is_completed).collect();
    incomplete_roots.sort_by(|a, b| compare_by_created_at(a, b, incomplete_sort));

    let mut completed_roots: Vec<&TodoItem> =
        roots.iter().copied().filter(|i| i.is_completed).collect();
    completed_roots.sort_by(|a, b| compare_by_created_at(a, b, completed_sort));

    let incomplete: Vec<TodoTreeNode> = incomplete_roots
        .into_iter()
        .map(|i| build_node(i, &children_by_parent, &attachments_by_todo))
        .collect();
    let completed: Vec<TodoTreeNode> = completed_roots
        .into_iter()
        .map(|i| build_node(i, &children_by_parent, &attachments_by_todo))
        .collect();

    let (total_count, incomplete_count, completed_count) = count_todo_stats(items);
    let completed_root_count = completed.len() as i32;

    GroupedTodoTree {
        incomplete,
        completed,
        show_completed_divider: completed_root_count >= 1,
        completed_root_count,
        total_count,
        incomplete_count,
        completed_count,
    }
}

pub fn collect_subtree_ids(items: &[TodoItem], root_id: &str) -> Vec<String> {
    let mut children_map: HashMap<&str, Vec<&str>> = HashMap::new();
    for item in items {
        if item.deleted_at.is_some() {
            continue;
        }
        if let Some(pid) = item.parent_id.as_deref() {
            children_map.entry(pid).or_default().push(item.id.as_str());
        }
    }

    let mut result: Vec<String> = Vec::new();
    let mut visited: HashSet<String> = HashSet::new();
    let mut stack: Vec<String> = vec![root_id.to_string()];

    while let Some(current) = stack.pop() {
        if !visited.insert(current.clone()) {
            continue;
        }
        if let Some(children) = children_map.get(current.as_str()) {
            for child_id in children {
                stack.push((*child_id).to_string());
            }
        }
        result.push(current);
    }

    result
}

pub fn should_auto_complete_parent(items: &[TodoItem], parent_id: &str) -> bool {
    let children: Vec<&TodoItem> = items
        .iter()
        .filter(|i| i.deleted_at.is_none() && i.parent_id.as_deref() == Some(parent_id))
        .collect();
    if children.is_empty() {
        return false;
    }
    children.iter().all(|c| c.is_completed)
}

pub fn count_todo_stats(items: &[TodoItem]) -> (i32, i32, i32) {
    let mut total = 0i32;
    let mut completed = 0i32;
    for item in items {
        if item.deleted_at.is_some() {
            continue;
        }
        total += 1;
        if item.is_completed {
            completed += 1;
        }
    }
    (total, total - completed, completed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::SyncStatus;

    fn make_todo(
        id: &str,
        parent_id: Option<&str>,
        depth: i32,
        is_completed: bool,
        created_at: i64,
    ) -> TodoItem {
        TodoItem {
            id: id.to_string(),
            project_id: "p1".to_string(),
            parent_id: parent_id.map(|s| s.to_string()),
            depth,
            content: format!("item {id}"),
            is_completed,
            completed_at: if is_completed { Some(created_at + 10) } else { None },
            created_at,
            updated_at: created_at,
            deleted_at: None,
            sync_version: 0,
            sync_status: SyncStatus::Local,
        }
    }

    #[test]
    fn depth_limit_enforced() {
        assert_eq!(compute_child_depth(None).unwrap(), 1);
        assert_eq!(compute_child_depth(Some(1)).unwrap(), 2);
        assert_eq!(compute_child_depth(Some(2)).unwrap(), 3);
        assert!(compute_child_depth(Some(3)).is_err());
        assert!(compute_child_depth(Some(0)).is_err());
    }

    #[test]
    fn build_tree_sorting_and_all_children_completed() {
        let items = vec![
            make_todo("r1", None, 1, false, 100),
            make_todo("r2", None, 1, false, 200),
            make_todo("r3", None, 1, true, 50),
            make_todo("c1", Some("r1"), 2, true, 150),
            make_todo("c2", Some("r1"), 2, true, 120),
            make_todo("g1", Some("c2"), 3, false, 130),
        ];

        let tree = build_todo_tree(&items, &[], SortOrder::Asc, SortOrder::Desc);
        assert_eq!(tree.incomplete.len(), 2);
        assert_eq!(tree.incomplete[0].todo.id, "r1");
        assert_eq!(tree.incomplete[1].todo.id, "r2");
        assert!(tree.incomplete[0].all_children_completed);
        // Children always sorted ASC regardless of root sort
        assert_eq!(tree.incomplete[0].children[0].todo.id, "c2");
        assert_eq!(tree.incomplete[0].children[1].todo.id, "c1");
        assert_eq!(tree.incomplete[0].children[0].children[0].todo.id, "g1");

        assert!(tree.show_completed_divider);
        assert_eq!(tree.completed_root_count, 1);
        assert_eq!(tree.total_count, 6);
        assert_eq!(tree.completed_count, 3);
        assert_eq!(tree.incomplete_count, 3);
    }

    #[test]
    fn subtree_and_auto_complete_parent() {
        let items = vec![
            make_todo("r1", None, 1, false, 100),
            make_todo("c1", Some("r1"), 2, true, 110),
            make_todo("c2", Some("r1"), 2, true, 120),
            make_todo("g1", Some("c2"), 3, false, 130),
            make_todo("other", None, 1, false, 200),
        ];

        let sub: HashSet<String> = collect_subtree_ids(&items, "r1").into_iter().collect();
        assert_eq!(sub.len(), 4);
        assert!(sub.contains("r1"));
        assert!(sub.contains("c1"));
        assert!(sub.contains("c2"));
        assert!(sub.contains("g1"));
        assert!(!sub.contains("other"));

        assert!(should_auto_complete_parent(&items, "r1"));
        assert!(!should_auto_complete_parent(&items, "c2"));
        assert!(!should_auto_complete_parent(&items, "other"));
    }
}
