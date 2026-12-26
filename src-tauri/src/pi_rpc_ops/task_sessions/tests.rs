use super::*;
use crate::test_support::task_world::{kanban, write_kanban, TaskWorld};
use pivan_domain::task::metadata::KanbanScheduler;
use pivan_domain::task::session_details::{Reviewed, SessionKind};
use serde_json::json;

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

#[test]
fn reads_matching_and_saved_files_once_without_following_symlinks() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let epic = "E0001-fixture";
    let task_name = "T0001-short";
    let task = TaskWorld::new(&root).task(epic, task_name, "✅ Done");
    let sessions = root.join("sessions");
    let directory = sessions.join("--workspace--");
    fs::create_dir_all(&directory).unwrap();
    let worker = directory.join(format!(
        "{}.jsonl",
        kanban_session_stem("workflow-build", 1, epic, task_name)
    ));
    let legacy = directory.join("legacy-session.jsonl");
    let other = directory.join(format!(
        "{}.jsonl",
        kanban_session_stem("workflow-other", 1, epic, "T0001-shorter")
    ));
    let review = directory.join(format!(
        "{}.jsonl",
        kanban_session_stem("review-refusal", 1, epic, task_name)
    ));
    let reply = |name, timestamp| {
        json!({"type":"message", "timestamp":timestamp, "message":{
            "role":"assistant","provider":"p","model":name,"usage":{"cost":{"total":1.0}}
        }})
        .to_string()
    };
    fs::write(&worker, reply("worker", "2026-12-24T10:00:00Z")).unwrap();
    fs::write(&legacy, reply("legacy", "2026-12-24T09:00:00Z")).unwrap();
    fs::write(&other, reply("not-this-task", "2026-12-24T10:00:00Z")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&other, &review).unwrap();
    #[cfg(not(unix))]
    fs::write(&review, "unreadable transcript").unwrap();
    let mut metadata = kanban("Done", "Done");
    metadata.scheduler = Some(KanbanScheduler {
        pi_session_path: Some(worker.to_string_lossy().into_owned()),
        session_cost_usd: Some(50.0),
        ..Default::default()
    });
    metadata.historical_execution_evidence = vec![
        json!({"field":"scheduler","value":{"piSessionPath":legacy,"executionModel":"p/stale"}}),
        json!({"field":"scheduler","value":{"piSessionPath":other,"executionModel":"p/wrong"}}),
    ];
    write_kanban(&task, &metadata);
    let details = read_from(&root, &task, &sessions, &directory).unwrap();
    assert_eq!(details.reviewed, Reviewed::No);
    assert_eq!(details.rows.len(), 3);
    assert_eq!(
        details
            .rows
            .iter()
            .filter_map(|row| row.model.as_deref())
            .collect::<Vec<_>>(),
        ["p/legacy", "p/worker"]
    );
    assert_eq!(
        details
            .rows
            .iter()
            .filter_map(|row| row.known_cost_usd)
            .sum::<f64>(),
        2.0
    );
    let last = details.rows.last().unwrap();
    assert_eq!(last.kind, SessionKind::Review);
    assert!(last.incomplete);
}

#[test]
fn planner_uses_local_create_replies_and_falls_back_without_touching_review_facts() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let task = TaskWorld::new(&root).task("E0001-fixture", "T0001-short", "✅ Done");
    let sessions = root.join("sessions");
    let directory = sessions.join("--workspace--");
    fs::create_dir_all(&directory).unwrap();
    let name = "guided-create-origin-test.jsonl";
    let planner = directory.join(name);
    let outside = root.join(name);
    let reply = |name, cost: f64| {
        json!({"type":"message", "message":{
            "role":"assistant", "timestamp":0, "provider":"p", "model":name,
            "usage":{"cost":{"total":cost}}
        }})
    };
    let history = format!(
        "{}\n{}\n{}\n",
        reply("a", 1.0),
        reply("a", 2.0),
        reply("b", 4.0)
    );
    let mut metadata = kanban("Done", "Done");
    metadata.planner_model = Some("p/saved".into());
    metadata.planning_session_cost_usd = Some(8.0);
    metadata.planner_session_path = Some(planner.to_str().unwrap().into());
    write_kanban(&task, &metadata);
    let rows = || {
        let details = read_from(&root, &task, &sessions, &directory).unwrap();
        assert_eq!(details.reviewed, Reviewed::No);
        assert!(!details.extra_fixes);
        details
            .rows
            .into_iter()
            .map(|row| {
                assert_eq!(row.kind, SessionKind::Planning);
                (row.model.unwrap(), row.known_cost_usd.unwrap())
            })
            .collect::<Vec<_>>()
    };
    let saved = vec![("p/saved".into(), 8.0)];
    assert_eq!(rows(), saved);
    fs::write(&planner, &history).unwrap();
    assert_eq!(rows(), [("p/a".into(), 3.0), ("p/b".into(), 4.0)]);
    for no_reply in [
        format!("{history}not json"),
        json!({"type":"model_change","provider":"p","modelId":"requested"}).to_string(),
    ] {
        fs::write(&planner, no_reply).unwrap();
        assert_eq!(rows(), saved);
    }
    fs::remove_file(&planner).unwrap();
    fs::write(&outside, &history).unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, &planner).unwrap();
        assert_eq!(rows(), saved);
    }
    metadata.planner_session_path = Some(outside.to_str().unwrap().into());
    write_kanban(&task, &metadata);
    assert_eq!(rows(), saved);
}

#[test]
fn only_a_worker_transcript_the_board_no_longer_records_is_earlier() {
    let root = tempfile::tempdir().unwrap();
    let task = TaskWorld::new(root.path()).task("E0001-demo", "T0001-one", "🟡 In progress");
    let transcript = |run: &str| {
        let stem = kanban_session_stem(run, 1, "E0001-demo", "T0001-one");
        format!("/sessions/{stem}.jsonl")
    };
    let task_text = task.to_str().unwrap();
    assert!(!is_earlier_worker(task_text, &transcript("workflow-old")));
    fs::write(
        task.join("kanban.json"),
        json!({"scheduler":{"piSession":"rpc", "piSessionPath":transcript("workflow-new")}})
            .to_string(),
    )
    .unwrap();
    assert!(is_earlier_worker(task_text, &transcript("workflow-old")));
    for kept in [
        transcript("workflow-new"),
        transcript("review-old"),
        transcript("friction-old"),
        "/sessions/pivan-1-2.jsonl".into(),
    ] {
        assert!(!is_earlier_worker(task_text, &kept), "{kept}");
    }
}
