use super::{
    eviction::{Edit, Facts, TaskFact},
    Watches,
};

const TASK: &str = "epics/E0001-demo/T0001-one";

struct Kept;

impl Facts for Kept {
    fn task(&mut self, _task: &str) -> TaskFact {
        TaskFact::Keep
    }

    fn conversation_missing(&mut self, _transcript: &str) -> bool {
        false
    }
}

fn published(autostart: bool) -> Watches {
    let mut watches = Watches::default();
    watches
        .delegate("planner".into(), "caller".into(), "request".into(), true)
        .unwrap();
    Edit::new(&mut watches, &mut Kept)
        .record_creator_launch("planner", autostart.then_some(1))
        .unwrap();
    watches.bind_creator("planner", TASK, "identity").unwrap();
    watches
}

#[test]
fn an_autostart_publication_marks_the_watch_nobody_asked_for() {
    assert_eq!(
        published(true).unrequested_autostart_watcher(TASK),
        Some("caller")
    );
    assert_eq!(published(false).unrequested_autostart_watcher(TASK), None);
}

#[test]
fn asking_to_watch_clears_the_mark_for_that_session_only() {
    let mut watches = published(true);
    watches.subscribe(TASK, "duty").unwrap();
    assert_eq!(watches.unrequested_autostart_watcher(TASK), Some("caller"));
    watches.subscribe(TASK, "caller").unwrap();
    assert_eq!(watches.unrequested_autostart_watcher(TASK), None);

    let mut watches = published(true);
    Edit::new(&mut watches, &mut Kept)
        .subscribe_all(&[TASK.into()], "caller")
        .unwrap();
    assert_eq!(watches.unrequested_autostart_watcher(TASK), None);
}

#[test]
fn saved_publications_without_the_mark_keep_reporting() {
    let mut saved = serde_json::to_value(published(true)).unwrap();
    saved["publications"][TASK]
        .as_object_mut()
        .unwrap()
        .remove("unrequestedWatcher");
    let older: Watches = serde_json::from_value(saved).unwrap();
    assert_eq!(older.unrequested_autostart_watcher(TASK), None);
    assert!(older.contains(TASK, "caller"));
}
