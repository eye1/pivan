use super::*;

const REPOSITORY: &str = "example/source";

fn row(workflow: u64, run: u64, conclusion: &str, failed_at: &str) -> Value {
    let revision = "a".repeat(40);
    let scope = format!("workflow:{workflow}");
    let outcome = serde_json::json!({"scope": scope, "name": "CI", "path": ".github/workflows/ci.yaml",
        "state": conclusion, "revision": revision, "runId": run, "attempt": 1,
        "updatedAt": failed_at, "url": format!("https://github.com/{REPOSITORY}/actions/runs/{run}")});
    let failures = if conclusion == "failed" {
        serde_json::json!({ scope.clone(): outcome.clone() })
    } else {
        serde_json::json!({})
    };
    serde_json::json!({"repository": REPOSITORY, "branch": "main", "state": conclusion, "revision": revision,
        "context": {"workflowId": workflow, "event": "push", "ref": "main", "pr": null},
        "current": true, "outcomes": { scope: outcome }, "failures": failures, "history": [], "error": null})
}

fn health(rows: &[Value], error: Option<&str>, eligibility: &str) -> Value {
    let contexts: serde_json::Map<_, _> = rows
        .iter()
        .map(|row| {
            let context = &row["context"];
            let key = serde_json::json!([context["workflowId"], "push", "main", null]).to_string();
            (key, row.clone())
        })
        .collect();
    let active = eligibility == "active";
    let count = |state: &str| rows.iter().filter(|row| row["state"] == state).count();
    let branches = if active { rows.len() } else { 0 };
    serde_json::json!({"schemaVersion": 2, "workspace": "/fixture", "checkedAt": "2026-12-01T00:00:00Z",
        "error": null, "tasks": [], "selectionIncomplete": false,
        "summary": {"enrolledRepositories": 1,
            "activeRepositories": usize::from(active && (error.is_some() || !rows.is_empty())),
            "retained": if active { 0 } else { count("failed") }, "notConfigured": 0, "branches": branches,
            "attention": if active { count("failed") } else { 0 },
            "pending": if active { count("pending") } else { 0 },
            "unavailable": usize::from(active && error.is_some())
                + usize::from(eligibility == "unknown")},
        "repositories": [{"repository": REPOSITORY, "providerId": 9, "error": error, "contexts": contexts,
            "eligibility": {"state": eligibility, "checkedAt": "2026-12-01T00:00:00Z", "references": []},
            "branches": {"main": {"repository": REPOSITORY, "branch": "main", "current": false,
                "revision": null, "state": "unavailable", "outcomes": {}, "failures": {},
                "history": [], "error": null}}}]})
}

fn observe(previous: &[FailedRun], raw: &Value) -> Vec<FailedRun> {
    assert!(
        valid_branch_health(raw),
        "fixture must be a valid observation"
    );
    known_runs(previous, raw)
}

fn ids(runs: &[FailedRun]) -> Vec<u64> {
    runs.iter().map(|run| run.run_id).collect()
}

const AT: &str = "2026-12-01T10:00:00Z";

#[test]
fn a_newer_run_replaces_a_failed_one_and_a_refused_read_keeps_it() {
    let failed = health(&[row(1, 10, "failed", AT)], None, "active");
    let known = observe(&[], &failed);
    assert_eq!(ids(&known), [10]);
    assert_eq!(known[0].locator()["workflowName"], "CI");
    let again = known_runs(&known, &failed);
    assert_eq!(again, known);
    assert!(new_runs(&known, &again).is_empty());
    assert_eq!(new_runs(&[], &known).len(), 1);

    let green = health(&[row(1, 11, "passed", AT)], None, "active");
    assert!(observe(&known, &green).is_empty());

    for kept in [
        observe(&known, &health(&[], Some("provider refused"), "active")),
        observe(&known, &health(&[], None, "unknown")),
        known_runs(&known, &Value::Null),
    ] {
        assert_eq!(ids(&kept), [10]);
    }
    let read_again = health(
        &[row(1, 11, "passed", AT)],
        Some("another read refused"),
        "active",
    );
    assert!(observe(&known, &read_again).is_empty());
    assert!(observe(&known, &health(&[], None, "inactive")).is_empty());
    assert!(observe(&known, &health(&[], None, "active")).is_empty());
}

fn switches(rows: &[(&str, i64)]) -> BTreeMap<String, i64> {
    rows.iter()
        .map(|(epic, since)| ((*epic).into(), *since))
        .collect()
}

fn facts(listing: &[&str]) -> RunFacts {
    RunFacts {
        epics: listing
            .iter()
            .map(|epic| {
                let listed = EpicRepositories {
                    repositories: vec!["Example/Source".into()],
                    error: None,
                };
                ((*epic).into(), listed)
            })
            .collect(),
        runs: vec![RunFact {
            repository: REPOSITORY.into(),
            run_id: 10,
            attempt: 1,
            repair: None,
            declined: None,
        }],
    }
}

fn known() -> Vec<FailedRun> {
    observe(&[], &health(&[row(1, 10, "failed", AT)], None, "active"))
}

fn items(on: &BTreeMap<String, i64>, facts: &RunFacts, epic: &str) -> Vec<u64> {
    run_items(on, facts, &known(), epic)
        .unwrap()
        .iter()
        .map(|item| item.run.run_id)
        .collect()
}

fn at(text: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(text)
        .unwrap()
        .timestamp_millis()
}

#[test]
fn the_epic_on_longest_is_responsible_and_a_switch_off_hands_over() {
    let facts = facts(&["E0001", "E0005"]);
    let early = at("2026-12-01T08:00:00Z");
    let later = at("2026-12-01T09:00:00Z");
    let both = switches(&[("E0001", later), ("E0005", early)]);
    assert!(items(&both, &facts, "E0001").is_empty());
    assert_eq!(items(&both, &facts, "E0005"), [10]);
    let tie = switches(&[("E0001", early), ("E0005", early)]);
    assert_eq!(items(&tie, &facts, "E0001"), [10]);

    assert_eq!(items(&switches(&[("E0001", later)]), &facts, "E0001"), [10]);
    let after = switches(&[("E0001", at("2026-12-01T11:00:00Z"))]);
    assert!(items(&after, &facts, "E0001").is_empty());

    let unlisted = facts_without_listing(&["E0001"]);
    assert!(items(&switches(&[("E0001", early)]), &unlisted, "E0001").is_empty());
}

fn facts_without_listing(epics: &[&str]) -> RunFacts {
    let mut facts = facts(&[]);
    for epic in epics {
        facts
            .epics
            .insert((*epic).into(), EpicRepositories::default());
    }
    facts
}

#[test]
fn repair_tasks_and_declines_close_an_item_and_an_unreadable_catalog_yields_none() {
    let on = switches(&[("E0001", at("2026-12-01T08:00:00Z"))]);
    let mut facts = facts(&["E0001"]);
    let owner = |open| {
        Some(RepairOwner {
            task_path: Some("/w/epics/E0001-a/T0002-repair".into()),
            open,
        })
    };
    facts.runs[0].repair = owner(false);
    assert!(items(&on, &facts, "E0001").is_empty());
    facts.runs[0].repair = owner(true);
    let unstarted = run_items(&on, &facts, &known(), "E0001").unwrap();
    assert!(unstarted[0].task.is_some());
    facts.runs[0].repair = None;
    facts.runs[0].declined = Some("Fixed on main".into());
    assert!(items(&on, &facts, "E0001").is_empty());

    facts.runs[0].declined = None;
    facts.epics.insert(
        "E0002".into(),
        EpicRepositories {
            repositories: Vec::new(),
            error: Some("invalid repository catalog".into()),
        },
    );
    assert_eq!(items(&on, &facts, "E0001"), [10], "E0002 has Duty off");
    let with_broken = switches(&[("E0001", 0), ("E0002", 0)]);
    assert!(run_items(&with_broken, &facts, &known(), "E0001")
        .unwrap_err()
        .contains("E0002"));
}
