use super::*;
use crate::pi_live::task_watch::{
    eviction::{Edit, Facts, TaskFact},
    ready::PLAN_READY,
    Payload, Source,
};

const PLANNER: &str = "/planner";
const ASSISTANT: &str = "/assistant";

struct Kept;

impl Facts for Kept {
    fn task(&mut self, _: &str) -> TaskFact {
        TaskFact::Keep
    }

    fn conversation_missing(&mut self, _: &str) -> bool {
        false
    }
}

fn looked_after(assistant: Option<&str>, watcher: &str) -> Watches {
    let mut watches = Watches::default();
    Edit::new(&mut watches, &mut Kept)
        .look_after(
            PLANNER,
            "request",
            watcher,
            Care {
                epic: "E0001".into(),
                planner_session_id: "planner-rpc".into(),
                assistant: assistant.map(str::to_owned),
                since_ms: 1,
            },
        )
        .unwrap();
    watches
}

fn turn(task: &str, request: Option<&str>, ended_with: &str, id: &str) -> IdleEvent {
    IdleEvent {
        version: 1,
        kind: "session.idle".into(),
        id: id.into(),
        time: "2026-01-01T00:00:00Z".into(),
        source: Source {
            task: task.into(),
            task_id: String::new(),
            creator_request_id: request.map(str::to_owned),
            session_id: "planner-rpc".into(),
            role: Role::Planning,
        },
        payload: Payload {
            lane: None,
            ended_with: ended_with.into(),
            last_response: id.into(),
            truncated: false,
            transcript: PLANNER.into(),
            recorded_facts: None,
        },
    }
}

fn pending(watches: &Watches, watcher: &str) -> Vec<String> {
    watches
        .pending(watcher)
        .iter()
        .map(|event| event.id.clone())
        .collect()
}

#[test]
fn a_duty_held_planner_is_heard_without_a_task_watch() {
    let duty = Care::duty_watcher("E0001");
    let mut watches = looked_after(None, &duty);
    watches.retain(&duty, turn("", Some("request"), "normal", "question"));
    assert_eq!(pending(&watches, &duty), ["question"]);

    watches.bind_creator(PLANNER, "task", "identity").unwrap();
    assert!(pending(&watches, &duty).is_empty());
    assert_eq!(watches.subscribers("task").count(), 0);
    assert!(watches.created("task", &duty, "identity"));
    assert!(watches
        .pending_ready()
        .all(|(_, _, recipient)| recipient.assistant == duty));

    watches.retain(&duty, turn("task", None, "normal", "after publication"));
    watches.retain("/other", turn("task", None, "normal", "not watching"));
    assert_eq!(pending(&watches, &duty), ["after publication"]);
    assert!(pending(&watches, "/other").is_empty());
}

#[test]
fn handing_over_moves_the_planner_but_not_the_assistant_task_watch() {
    let duty = Care::duty_watcher("E0001");
    let mut watches = looked_after(Some(ASSISTANT), ASSISTANT);
    watches.bind_creator(PLANNER, "task", "identity").unwrap();
    watches.retain(ASSISTANT, turn("task", None, "normal", "question"));

    watches.hand_over(PLANNER, &duty);

    assert_eq!(watches.care(PLANNER).unwrap().1, duty);
    assert!(watches.care(PLANNER).unwrap().0.held_by_duty(&duty));
    assert_eq!(pending(&watches, &duty), ["question"]);
    assert!(pending(&watches, ASSISTANT).is_empty());
    assert!(watches.contains("task", ASSISTANT));
    assert!(watches.created("task", &duty, "identity"));
    assert!(watches
        .pending_ready()
        .all(|(_, _, recipient)| recipient.assistant == duty));
}

#[test]
fn a_later_turn_and_an_undelivered_plan_ready_notice_do_not_replace_each_other() {
    let duty = Care::duty_watcher("E0001");
    let mut watches = looked_after(None, &duty);
    watches.bind_creator(PLANNER, "task", "identity").unwrap();
    watches.retain(&duty, turn("task", None, PLAN_READY, "ready"));
    watches.retain(&duty, turn("task", None, "normal", "follow-up"));
    watches.retain(&duty, turn("task", None, "normal", "latest"));
    assert_eq!(pending(&watches, &duty), ["ready", "latest"]);
}

#[test]
fn a_duty_conversation_that_takes_a_planner_over_watches_what_it_published() {
    let placeholder = Care::duty_watcher("E0001");
    let mut watches = looked_after(None, &placeholder);
    watches.bind_creator(PLANNER, "task", "identity").unwrap();
    for (watcher, watching) in [
        ("/first", vec!["/first"]),
        (placeholder.as_str(), vec!["/first"]),
        ("/second", vec!["/first", "/second"]),
        ("/third", vec!["/first", "/third"]),
    ] {
        Edit::new(&mut watches, &mut Kept).hand_over(PLANNER, watcher);
        let subscribers: Vec<_> = watches.subscribers("task").collect();
        assert_eq!(subscribers, watching, "{watcher}");
    }
}
