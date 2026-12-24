use super::*;

fn task(workspace: &Path, name: &str, status: &str, trace: &str) -> String {
    let relative = format!("epics/E0005-pivan/{name}");
    let folder = workspace.join(&relative);
    fs::create_dir_all(&folder).unwrap();
    fs::write(
        folder.join("checklist.md"),
        format!("## Status: {status}\n**Closed at:** 2026-12-24T12:00:00Z\n"),
    )
    .unwrap();
    fs::write(folder.join("trace.md"), trace).unwrap();
    relative
}

#[test]
fn lists_this_epics_finished_tasks_that_still_lack_a_mark() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let since = chrono::DateTime::parse_from_rfc3339("2026-12-24T11:00:00Z")
        .unwrap()
        .timestamp_millis();
    let open = task(root, "T0001-open", "✅ Done", "");
    task(
        root,
        "T0002-decided",
        "✅ Done",
        "### 2026-12-24 12:01 — Review decided\n",
    );
    task(root, "T0003-working", "🟡 In progress", "");
    let friction = task(
        root,
        "T0004-friction",
        "✅ Done",
        "### 2026-12-24 12:01 — Review decided\n",
    );
    fs::write(
        root.join(&friction).join("friction.md"),
        "### 2026-12-24 11:50 — slow\n\n- Cost: retries\n",
    )
    .unwrap();
    let names: Vec<_> = open_items(root, "E0005", since)
        .into_iter()
        .map(|item| item.task)
        .collect();
    assert_eq!(names, [open.clone(), friction]);
    assert!(open_items(root, "E0006", since).is_empty());
    assert!(open_items(root, "E0005", since + 24 * 3_600_000).is_empty());
    assert_eq!(epic_of(&open), Some("E0005"));
    assert!(is_done(root, &open));
    assert!(!is_done(root, "epics/E0005-pivan/T0003-working"));
}
