use std::cmp::Ordering;
use std::collections::HashSet;

use crate::core::models::{
    NoteParagraph, SortOrder, TodoAttachment, TodoItem, TodoSearchResult, TodoTreeNode,
};
use crate::core::todo_tree::build_todo_tree;

/// Filter and sort note paragraphs according to search query and `show_archived`.
/// - Non-search mode: respects `show_archived`, sorted by `order_index ASC, created_at ASC, id ASC`.
/// - Search mode: includes archived paragraphs automatically, case-insensitive substring match,
///   unarchived first, then `created_at DESC, id ASC`.
pub fn filter_and_sort_note_paragraphs(
    paragraphs: &[NoteParagraph],
    query: &str,
    show_archived: bool,
) -> Vec<NoteParagraph> {
    let q = query.trim().to_lowercase();
    let mut active: Vec<NoteParagraph> = paragraphs
        .iter()
        .filter(|p| p.deleted_at.is_none())
        .cloned()
        .collect();

    if q.is_empty() {
        active.retain(|p| show_archived || !p.is_archived);
        active.sort_by(|a, b| {
            a.order_index
                .cmp(&b.order_index)
                .then_with(|| a.created_at.cmp(&b.created_at))
                .then_with(|| a.id.cmp(&b.id))
        });
        return active;
    }

    active.retain(|p| p.content.to_lowercase().contains(&q));
    active.sort_by(|a, b| {
        (a.is_archived as u8)
            .cmp(&(b.is_archived as u8))
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    active
}

fn compare_search_nodes(a: &TodoTreeNode, b: &TodoTreeNode) -> Ordering {
    (a.todo.is_completed as u8)
        .cmp(&(b.todo.is_completed as u8))
        .then_with(|| b.todo.created_at.cmp(&a.todo.created_at))
        .then_with(|| a.todo.id.cmp(&b.todo.id))
}

/// Search across all non-deleted todos (including completed), pruning branches
/// to preserve matched nodes and their ancestor paths.
pub fn search_todo_tree(
    items: &[TodoItem],
    attachments: &[TodoAttachment],
    query: &str,
) -> TodoSearchResult {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return TodoSearchResult {
            incomplete: Vec::new(),
            completed: Vec::new(),
            matched_todo_ids: Vec::new(),
            total_matched_count: 0,
            completed_root_count: 0,
            show_completed_divider: false,
        };
    }

    let full_tree = build_todo_tree(items, attachments, SortOrder::Desc, SortOrder::Desc);
    let mut matched_set: HashSet<String> = HashSet::new();
    let mut matched_ids: Vec<String> = Vec::new();

    fn prune_node(
        node: TodoTreeNode,
        q: &str,
        matched_set: &mut HashSet<String>,
        matched_ids: &mut Vec<String>,
    ) -> Option<TodoTreeNode> {
        let self_match = node.todo.content.to_lowercase().contains(q);
        if self_match && matched_set.insert(node.todo.id.clone()) {
            matched_ids.push(node.todo.id.clone());
        }

        let mut pruned_children = Vec::new();
        for child in node.children {
            if let Some(kept) = prune_node(child, q, matched_set, matched_ids) {
                pruned_children.push(kept);
            }
        }

        if !self_match && pruned_children.is_empty() {
            return None;
        }

        pruned_children.sort_by(compare_search_nodes);

        Some(TodoTreeNode {
            todo: node.todo,
            children: pruned_children,
            attachments: node.attachments,
            all_children_completed: node.all_children_completed,
        })
    }

    let mut incomplete = Vec::new();
    let mut completed = Vec::new();

    for root in full_tree.incomplete.into_iter().chain(full_tree.completed) {
        if let Some(kept) = prune_node(root, &q, &mut matched_set, &mut matched_ids) {
            if kept.todo.is_completed {
                completed.push(kept);
            } else {
                incomplete.push(kept);
            }
        }
    }

    incomplete.sort_by(|a, b| {
        b.todo
            .created_at
            .cmp(&a.todo.created_at)
            .then_with(|| a.todo.id.cmp(&b.todo.id))
    });
    completed.sort_by(|a, b| {
        b.todo
            .created_at
            .cmp(&a.todo.created_at)
            .then_with(|| a.todo.id.cmp(&b.todo.id))
    });

    let total_matched_count = matched_ids.len() as i32;
    let completed_root_count = completed.len() as i32;

    TodoSearchResult {
        incomplete,
        completed,
        matched_todo_ids: matched_ids,
        total_matched_count,
        completed_root_count,
        show_completed_divider: completed_root_count >= 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::SyncStatus;

    fn make_todo(
        id: &str,
        parent_id: Option<&str>,
        depth: i32,
        content: &str,
        is_completed: bool,
        created_at: i64,
    ) -> TodoItem {
        TodoItem {
            id: id.to_string(),
            project_id: "p1".to_string(),
            parent_id: parent_id.map(|s| s.to_string()),
            depth,
            content: content.to_string(),
            is_completed,
            completed_at: if is_completed { Some(created_at) } else { None },
            created_at,
            updated_at: created_at,
            deleted_at: None,
            sync_version: 0,
            sync_status: SyncStatus::Local,
        }
    }

    fn make_note(id: &str, order_index: i32, content: &str, is_archived: bool, created_at: i64) -> NoteParagraph {
        NoteParagraph {
            id: id.to_string(),
            project_id: "p1".to_string(),
            order_index,
            content: content.to_string(),
            is_archived,
            archived_at: if is_archived { Some(created_at) } else { None },
            created_at,
            updated_at: created_at,
            deleted_at: None,
            sync_version: 0,
            sync_status: SyncStatus::Local,
        }
    }

    #[test]
    fn todo_search_prunes_unrelated_branches() {
        let items = vec![
            make_todo("r1", None, 1, "主任务", false, 100),
            make_todo("c1", Some("r1"), 2, "无关子项", false, 110),
            make_todo("c2", Some("r1"), 2, "目标关键字", false, 120),
            make_todo("r2", None, 1, "另一个无关任务", false, 200),
            make_todo("r3", None, 1, "已完成目标", true, 300),
        ];

        let res = search_todo_tree(&items, &[], "目标");
        assert_eq!(res.total_matched_count, 2);
        assert_eq!(res.incomplete.len(), 1);
        assert_eq!(res.incomplete[0].todo.id, "r1");
        assert_eq!(res.incomplete[0].children.len(), 1);
        assert_eq!(res.incomplete[0].children[0].todo.id, "c2");
        assert_eq!(res.completed.len(), 1);
        assert_eq!(res.completed[0].todo.id, "r3");
        assert!(res.show_completed_divider);
    }

    #[test]
    fn note_search_includes_archived_and_sorts_active_first() {
        let notes = vec![
            make_note("n1", 0, "Alpha note", false, 100),
            make_note("n2", 1, "alpha archived", true, 500),
            make_note("n3", 2, "other text", false, 200),
            make_note("n4", 3, "ALPHA newer", false, 300),
        ];

        let non_search = filter_and_sort_note_paragraphs(&notes, "", false);
        assert_eq!(
            non_search.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(),
            vec!["n1", "n3", "n4"]
        );

        let search_res = filter_and_sort_note_paragraphs(&notes, "alpha", false);
        assert_eq!(
            search_res.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(),
            vec!["n4", "n1", "n2"]
        );
    }
}
