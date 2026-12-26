use super::*;
use crate::pi_live::task_watch::{Payload, Role, Source, MAX_LINKS, MAX_TASKS_PER_WATCHER};

#[derive(Default)]
struct Observed<'a> {
    tasks: BTreeMap<&'a str, TaskFact>,
    missing: BTreeSet<&'a str>,
    probes: usize,
}

impl Facts for Observed<'_> {
    fn task(&mut self, task: &str) -> TaskFact {
        self.probes += 1;
        self.tasks.get(task).copied().unwrap_or(TaskFact::Keep)
    }

    fn conversation_missing(&mut self, transcript: &str) -> bool {
        self.probes += 1;
        self.missing.contains(transcript)
    }
}

fn report(task: &str, request: Option<&str>, transcript: &str) -> IdleEvent {
    IdleEvent {
        version: 1,
        kind: "session.idle".into(),
        id: transcript.into(),
        time: "2026-01-01T00:00:00Z".into(),
        source: Source {
            task: task.into(),
            task_id: task.into(),
            creator_request_id: request.map(str::to_owned),
            session_id: "worker".into(),
            role: Role::Implementation,
        },
        payload: Payload {
            lane: None,
            ended_with: "end".into(),
            last_response: "Outcome".into(),
            truncated: false,
            transcript: transcript.into(),
            recorded_facts: None,
        },
    }
}

#[test]
fn dead_then_oldest_closed_without_events_then_oldest_with_events() {
    let mut watches = Watches::default();
    let tasks = [
        "missing",
        "newer",
        "older",
        "reported-newer",
        "reported-older",
        "keep",
    ];
    for task in tasks {
        watches.subscribe(task, "owner").unwrap();
        watches.bind_creator("owner", task, "identity").unwrap();
    }
    watches.subscribe("keep", "missing-owner").unwrap();
    for task in ["reported-newer", "reported-older"] {
        watches.retain("owner", report(task, None, "reporter"));
    }
    watches
        .delegate("new-creator".into(), "owner".into(), "request".into(), true)
        .unwrap();
    let mut observed = Observed {
        tasks: BTreeMap::from([
            ("missing", TaskFact::Missing),
            ("newer", TaskFact::Closed(20)),
            ("older", TaskFact::Closed(10)),
            ("reported-newer", TaskFact::Closed(2)),
            ("reported-older", TaskFact::Closed(1)),
        ]),
        missing: BTreeSet::from(["missing-owner", "new-creator"]),
        probes: 0,
    };
    let mut candidates = watches
        .evictions(&mut observed, &Protection::default())
        .into_iter();
    for _ in 0..2 {
        candidates.next().unwrap().remove(&mut watches);
    }
    assert!(!watches.contains("keep", "missing-owner"));
    assert!(!watches.created("missing", "owner", "identity"));
    for task in ["older", "newer", "reported-older", "reported-newer"] {
        candidates.next().unwrap().remove(&mut watches);
        assert!(!watches.contains(task, "owner"), "expected {task} next");
        assert!(!watches.created(task, "owner", "identity"));
        assert!(watches
            .pending("owner")
            .iter()
            .all(|event| event.source.task != task));
    }
    assert!(candidates.next().is_none());
    assert!(watches.contains("keep", "owner"));
    assert_eq!(
        watches.creator_watch("new-creator"),
        Some(("request", "owner"))
    );
}

#[test]
fn per_watcher_room_preserves_ownership_other_watchers_and_the_new_watch() {
    let mut watches = Watches::default();
    watches.bind_creator("owner", "closed", "identity").unwrap();
    watches.subscribe("closed", "other").unwrap();
    let mut observed = Observed {
        tasks: BTreeMap::from([
            ("closed", TaskFact::Closed(10)),
            ("requested-again", TaskFact::Closed(5)),
            ("target", TaskFact::Closed(0)),
        ]),
        ..Observed::default()
    };
    let mut edit = Edit::new(&mut watches, &mut observed);
    edit.subscribe("closed", "owner").unwrap();
    edit.subscribe("requested-again", "owner").unwrap();
    for i in 2..MAX_TASKS_PER_WATCHER {
        edit.subscribe(&format!("open-{i}"), "owner").unwrap();
    }
    assert!(edit.contains("closed", "owner"));
    assert_eq!(observed.probes, 0, "no cleanup check below the limit");
    let mut edit = Edit::new(&mut watches, &mut observed);
    edit.subscribe_all(&["target".into(), "requested-again".into()], "owner")
        .unwrap();
    assert!(!edit.contains("closed", "owner"));
    assert!(edit.contains("closed", "other"));
    assert!(edit.contains("requested-again", "owner"));
    assert!(edit.contains("open-2", "owner"));
    assert!(edit.created("closed", "owner", "identity"));
    let protected = edit.finish();
    for candidate in watches.evictions(&mut observed, &protected) {
        candidate.remove(&mut watches);
    }
    assert!(watches.contains("target", "owner"));
}

#[test]
fn a_full_watcher_with_only_open_or_unknown_tasks_is_refused_without_losing_watches() {
    let mut watches = Watches::default();
    for i in 0..MAX_TASKS_PER_WATCHER {
        watches.subscribe(&format!("open-{i}"), "owner").unwrap();
    }
    let mut observed = Observed::default();
    let mut edit = Edit::new(&mut watches, &mut observed);
    assert_eq!(
        edit.subscribe("another", "owner").unwrap_err(),
        Limit::Links.message()
    );
    assert_eq!(edit.tasks("owner").count(), MAX_TASKS_PER_WATCHER);
    assert!(!edit.contains("another", "owner"));
}

#[test]
fn global_link_room_replaces_one_closed_group_and_reserves_the_new_creator_watch() {
    let mut watches = Watches::default();
    for i in 0..MAX_LINKS {
        watches.insert_watch("closed", &format!("watcher-{i}"));
    }
    let mut observed = Observed {
        tasks: BTreeMap::from([("closed", TaskFact::Closed(1))]),
        ..Observed::default()
    };
    Edit::new(&mut watches, &mut observed)
        .delegate("creator".into(), "owner".into(), "request".into(), true)
        .unwrap();
    assert_eq!(watches.subscribers("closed").count(), 0);
    assert_eq!(watches.creator_watch("creator"), Some(("request", "owner")));
}

#[test]
fn pending_creator_room_uses_the_coordinator_and_reclaims_the_request_and_event() {
    let mut watches = Watches::default();
    for i in 1..MAX_LINKS {
        watches
            .delegate(
                format!("creator-{i}"),
                "present".into(),
                format!("request-{i}"),
                false,
            )
            .unwrap();
    }
    watches
        .delegate("old".into(), "gone".into(), "old-request".into(), true)
        .unwrap();
    watches.retain("gone", report("", Some("old-request"), "old"));
    let mut observed = Observed {
        missing: BTreeSet::from(["gone", "creator-1"]),
        ..Observed::default()
    };
    Edit::new(&mut watches, &mut observed)
        .delegate("new".into(), "present".into(), "new-request".into(), false)
        .unwrap();
    assert!(!watches.delegated_creators.contains_key("old"));
    assert!(watches.pending("gone").is_empty());
    assert!(watches.delegated_creators.contains_key("creator-1"));
    assert!(watches.delegated_creators.contains_key("new"));
}

#[test]
fn created_task_room_preserves_the_full_watcher_slot_reserved_for_a_pending_creator() {
    let mut watches = Watches::default();
    for i in 0..MAX_LINKS {
        watches
            .bind_creator("present", &format!("task-{i}"), "old")
            .unwrap();
    }
    for i in 1..MAX_TASKS_PER_WATCHER {
        watches.subscribe(&format!("open-{i}"), "present").unwrap();
    }
    watches
        .delegate("new".into(), "present".into(), "request".into(), true)
        .unwrap();
    let mut observed = Observed {
        tasks: BTreeMap::from([("task-0", TaskFact::Closed(1))]),
        ..Observed::default()
    };
    Edit::new(&mut watches, &mut observed)
        .bind_creator("new", "published", "id")
        .unwrap();
    assert!(watches.created("published", "present", "id"));
    assert!(watches.contains("published", "present"));
    assert!(!watches.created("task-0", "present", "old"));
    assert!(watches.created("task-1", "present", "old"));
    assert_eq!(watches.creator_watch("new"), None);
}
