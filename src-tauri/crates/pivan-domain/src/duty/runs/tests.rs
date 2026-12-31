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
        "error": null, "selectionIncomplete": false,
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

fn unlisted(mut facts: RunFacts, epic: &str, error: Option<&str>) -> RunFacts {
    let listed = EpicRepositories {
        repositories: Vec::new(),
        error: error.map(str::to_owned),
    };
    facts.epics.insert(epic.into(), listed);
    facts
}

fn known() -> Vec<FailedRun> {
    observe(&[], &health(&[row(1, 10, "failed", AT)], None, "active"))
}

fn owned(work: &RunWork) -> Vec<&str> {
    work.items.keys().map(String::as_str).collect()
}

fn standing(id: &str, finished: bool, tasks: usize) -> EpicStanding {
    EpicStanding {
        id: id.into(),
        finished,
        tasks,
    }
}

#[test]
fn the_unfinished_epic_with_the_most_tasks_owns_a_run_lowest_id_on_a_tie() {
    let epics = [
        standing("E0001", false, 2),
        standing("E0003", true, 9),
        standing("E0005", false, 7),
        standing("E0002", false, 7),
    ];
    let order = owner_order(&epics);
    assert_eq!(order, ["E0002", "E0005", "E0001"]);

    let all = facts(&["E0001", "E0005"]);
    let all = unlisted(all, "E0002", None);
    assert_eq!(owned(&run_items(&order, &all, &known(), 0)), ["E0005"]);
    let none = unlisted(
        unlisted(unlisted(facts(&[]), "E0001", None), "E0002", None),
        "E0005",
        None,
    );
    let work = run_items(&order, &none, &known(), 0);
    assert!(owned(&work).is_empty() && work.error.is_none());
}

#[test]
fn an_unreadable_catalog_blocks_only_an_owner_it_could_change() {
    let order = ["E0005", "E0001"];
    let below = unlisted(facts(&["E0005"]), "E0001", Some("broken"));
    let work = run_items(&order, &below, &known(), 0);
    assert_eq!(owned(&work), ["E0005"]);
    assert!(work.unowned.is_empty() && work.error.is_none());

    let above = unlisted(facts(&["E0001"]), "E0005", Some("broken"));
    let work = run_items(&order, &above, &known(), 0);
    assert!(owned(&work).is_empty());
    assert_eq!(work.unowned, [known()[0].key()].into());
    assert!(work.error.unwrap().contains("E0005"));
}

#[test]
fn a_run_from_before_the_cut_off_and_a_closed_one_are_no_items() {
    let order = ["E0001"];
    let at = chrono::DateTime::parse_from_rfc3339(AT)
        .unwrap()
        .timestamp_millis();
    let mut facts = facts(&order);
    let items = |facts: &RunFacts, since| run_items(&order, facts, &known(), since).items;
    assert_eq!(items(&facts, at - 1).len(), 1);
    assert!(items(&facts, at).is_empty());
    let owner = |open| {
        Some(RepairOwner {
            task_path: Some("/w/epics/E0001-a/T0002-repair".into()),
            open,
        })
    };
    facts.runs[0].repair = owner(false);
    assert!(items(&facts, 0).is_empty());
    facts.runs[0].repair = owner(true);
    assert!(items(&facts, 0)["E0001"][0].task.is_some());
    facts.runs[0].repair = None;
    facts.runs[0].declined = Some("Fixed on main".into());
    assert!(items(&facts, 0).is_empty());
    let declined = |since| run_items(&order, &facts, &known(), since).declined;
    assert_eq!(declined(at - 1)["E0001"][0].run.run_id, 10);
    assert!(declined(at).is_empty());
}
