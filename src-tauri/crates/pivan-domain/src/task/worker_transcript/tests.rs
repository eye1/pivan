use super::*;

#[test]
fn recognizes_exact_worker_and_review_stems_using_the_writer_format() {
    let epic = "E0001-fixture";
    let task = "T0001-short";
    for (run, review) in [("workflow-case", false), ("review-case", true)] {
        let filename = format!("{}.jsonl", kanban_session_stem(run, 10, epic, task));
        assert_eq!(task_session(&filename, epic, task), Some(review));
        assert_eq!(task_session(&filename, epic, "T0001-shorter"), None);
        assert_eq!(task_session(&filename, "E0002-elsewhere", task), None);
        let long = format!("{task}-{}", "long".repeat(50));
        let truncated = kanban_session_stem(run, 1, epic, &long);
        assert_eq!(truncated.len(), 180);
        assert_eq!(
            task_session(&format!("{truncated}.jsonl"), epic, &long),
            Some(review)
        );
    }
    let ordinary = format!("{}.jsonl", kanban_session_stem("ordinary", 1, epic, task));
    assert_eq!(task_session(&ordinary, epic, task), None);
}
