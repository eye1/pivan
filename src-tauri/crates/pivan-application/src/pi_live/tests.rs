use super::*;
use std::cell::RefCell;
use std::collections::VecDeque;

#[derive(Default)]
struct Commands {
    effects: Vec<&'static str>,
    fail: &'static str,
}
impl CommandChannel for Commands {
    fn cancel_successor(&mut self) -> Result<(), String> {
        self.effect("cancel")
    }
    fn invalidate_start(&mut self) -> Result<(), String> {
        self.effect("start")
    }
    fn invalidate_creation(&mut self) -> Result<(), String> {
        self.effect("creation")
    }
    fn write(&mut self) -> Result<(), String> {
        self.effect("write")
    }
}
impl Commands {
    fn effect(&mut self, effect: &'static str) -> Result<(), String> {
        self.effects.push(effect);
        if self.fail == effect {
            Err(effect.into())
        } else {
            Ok(())
        }
    }
}

#[test]
fn abort_and_identity_change_preserve_channel_failure_policy() {
    let mut channel = Commands {
        fail: "cancel",
        ..Default::default()
    };
    send(CommandIntent::Abort, &mut channel).unwrap();
    assert_eq!(channel.effects, ["cancel", "write"]);
    channel.effects.clear();
    send(CommandIntent::ChangeSession, &mut channel).unwrap();
    assert_eq!(channel.effects, ["cancel", "start", "creation", "write"]);
    channel.effects.clear();
    channel.fail = "start";
    assert_eq!(
        send(CommandIntent::ChangeSession, &mut channel),
        Err("start".into())
    );
    assert_eq!(channel.effects, ["cancel", "start"]);
    channel.effects.clear();
    channel.fail = "creation";
    assert_eq!(
        send(CommandIntent::ChangeSession, &mut channel),
        Err("creation".into())
    );
    assert_eq!(channel.effects, ["cancel", "start", "creation"]);
    channel.effects.clear();
    channel.fail = "write";
    assert_eq!(
        send(CommandIntent::Continue, &mut channel),
        Err("write".into())
    );
    assert_eq!(channel.effects, ["write"]);
}

struct Lease<'a>(&'a RefCell<Vec<String>>);
impl Drop for Lease<'_> {
    fn drop(&mut self) {
        self.0.borrow_mut().push("lease released".into());
    }
}
struct Runtime<'a> {
    log: &'a RefCell<Vec<String>>,
    fail: &'static str,
    retained: Option<Lease<'a>>,
}
impl<'a> Startup for Runtime<'a> {
    type Lease = Lease<'a>;
    type Prepared = ();
    type Process = ();
    fn admit(&mut self) -> Result<Self::Lease, String> {
        self.step("admit")?;
        Ok(Lease(self.log))
    }
    fn prepare(&mut self) -> Result<(), String> {
        self.step("prepare")
    }
    fn launch(&mut self, _: &Self::Lease, _: &mut ()) -> Result<(), String> {
        self.step("launch")
    }
    fn install(&mut self, _: (), _: &()) -> Result<(), String> {
        self.step("install")
    }
    fn retain(&mut self, lease: Self::Lease, _: ()) -> Result<(), String> {
        self.step("retain")?;
        self.retained = Some(lease);
        Ok(())
    }
}
impl Runtime<'_> {
    fn step(&self, step: &str) -> Result<(), String> {
        self.log.borrow_mut().push(step.into());
        if self.fail == step {
            Err(format!("failed {step}"))
        } else {
            Ok(())
        }
    }
}

#[test]
fn startup_failure_releases_admission_without_starting_later_effects() {
    for (failed, expected) in [
        ("admit", vec!["admit"]),
        ("prepare", vec!["admit", "prepare", "lease released"]),
        (
            "launch",
            vec!["admit", "prepare", "launch", "lease released"],
        ),
        (
            "install",
            vec!["admit", "prepare", "launch", "install", "lease released"],
        ),
        (
            "retain",
            vec![
                "admit",
                "prepare",
                "launch",
                "install",
                "retain",
                "lease released",
            ],
        ),
    ] {
        let log = RefCell::new(vec![]);
        let mut runtime = Runtime {
            log: &log,
            fail: failed,
            retained: None,
        };
        assert_eq!(start(&mut runtime), Err(format!("failed {failed}")));
        assert!(runtime.retained.is_none());
        assert_eq!(*log.borrow(), expected);
    }
}

#[test]
fn successful_start_retains_admission_through_idle_until_owner_drops() {
    let log = RefCell::new(vec![]);
    let mut runtime = Runtime {
        log: &log,
        fail: "",
        retained: None,
    };
    start(&mut runtime).unwrap();
    assert_eq!(
        *log.borrow(),
        ["admit", "prepare", "launch", "install", "retain"]
    );
    drop(runtime.retained.take());
    assert_eq!(log.borrow().last().unwrap(), "lease released");
}

struct Process<'a> {
    log: &'a RefCell<Vec<&'static str>>,
    fail: &'static str,
}
impl ProcessInstallation for Process<'_> {
    fn capture(&mut self) -> Result<(), String> {
        self.log.borrow_mut().push("capture");
        if self.fail == "capture" {
            Err("missing pipe".into())
        } else {
            Ok(())
        }
    }
    fn register(&mut self) -> Result<(), String> {
        self.log.borrow_mut().push("register");
        if self.fail == "register" {
            Err("duplicate session".into())
        } else {
            Ok(())
        }
    }
    fn stop(&mut self) {
        self.log.borrow_mut().push("kill/wait");
    }
    fn start_workers(self) {
        self.log.borrow_mut().push("workers");
    }
}

#[test]
fn registration_failure_stops_owned_process_without_workers() {
    let log = RefCell::new(vec![]);
    assert_eq!(
        install(Process {
            log: &log,
            fail: "register"
        }),
        Err("duplicate session".into())
    );
    assert_eq!(*log.borrow(), ["capture", "register", "kill/wait"]);
}

#[test]
fn successful_install_starts_workers_after_registration() {
    let log = RefCell::new(vec![]);
    install(Process {
        log: &log,
        fail: "",
    })
    .unwrap();
    assert_eq!(*log.borrow(), ["capture", "register", "workers"]);
}

#[test]
fn capture_failure_is_reported_without_registering_or_starting_workers() {
    let log = RefCell::new(vec![]);
    assert_eq!(
        install(Process {
            log: &log,
            fail: "capture"
        }),
        Err("missing pipe".into())
    );
    let effects = log.borrow();
    assert!(!effects.contains(&"register"));
    assert!(!effects.contains(&"workers"));
}

#[derive(Default)]
struct Stream {
    input: VecDeque<Result<StreamItem, String>>,
    facts: Vec<String>,
    responses: Vec<(Option<serde_json::Value>, bool)>,
    eof: Option<String>,
    start_failure: bool,
    successor_failure: bool,
}
impl EventSink for Stream {
    fn publish(&mut self, event: PiRpcEvent) {
        match event {
            PiRpcEvent::AgentStart => self.facts.push("start".into()),
            PiRpcEvent::AgentEnd { .. } => self.facts.push("end".into()),
            PiRpcEvent::AgentSettled { .. } => self.facts.push("done".into()),
            PiRpcEvent::Error { message, .. } => self.facts.push(message),
            PiRpcEvent::Response { id, success, .. } => self.responses.push((id, success)),
            PiRpcEvent::TextDelta(_)
            | PiRpcEvent::ThinkingDelta(_)
            | PiRpcEvent::ThinkingEnd
            | PiRpcEvent::MessageEnd { .. }
            | PiRpcEvent::AssistantBoundary { .. }
            | PiRpcEvent::ToolUse { .. }
            | PiRpcEvent::ToolResult { .. }
            | PiRpcEvent::ToolCallStart { .. }
            | PiRpcEvent::ToolCallDelta { .. }
            | PiRpcEvent::ToolCallEnd { .. }
            | PiRpcEvent::Question { .. }
            | PiRpcEvent::TurnStart
            | PiRpcEvent::TurnEnd
            | PiRpcEvent::QueueUpdate { .. }
            | PiRpcEvent::ToolExecutionUpdate { .. }
            | PiRpcEvent::Progress { .. }
            | PiRpcEvent::CompactionStart { .. }
            | PiRpcEvent::CompactionEnd { .. }
            | PiRpcEvent::Skipped(_) => self.facts.push("activity".into()),
        }
    }
    fn status(&mut self, status: &str) {
        self.facts.push(status.into());
    }
}
impl LiveStream for Stream {
    fn next(&mut self) -> Result<StreamItem, String> {
        self.input.pop_front().unwrap_or(Ok(StreamItem::Eof))
    }
    fn eof_failure(&mut self) -> Option<String> {
        self.eof.take()
    }
    fn settle_start(&mut self, cancelled: bool) -> Result<(), String> {
        self.facts.push(format!("start settlement {cancelled}"));
        if self.start_failure {
            Err("bad evidence".into())
        } else {
            Ok(())
        }
    }
    fn settle_successor(&mut self, cancelled: bool) -> Result<(), String> {
        self.facts.push(format!("successor settlement {cancelled}"));
        if self.successor_failure {
            Err("bad evidence".into())
        } else {
            Ok(())
        }
    }
    fn remove_session(&mut self) {
        self.facts.push("removed".into());
    }
    fn stop_process(&mut self) {
        self.facts.push("stopped".into());
    }
}
#[test]
fn acceptance_rejection_and_agent_end_never_settle_an_active_run() {
    let mut stream = Stream {
        input: VecDeque::from(
            [
                PiRpcEvent::AgentStart,
                PiRpcEvent::Response {
                    id: Some("accepted".into()),
                    command: "prompt".into(),
                    data: serde_json::Value::Null,
                    success: true,
                    error: None,
                },
                PiRpcEvent::AgentEnd { will_retry: true },
                PiRpcEvent::Response {
                    id: Some("rejected".into()),
                    command: "prompt".into(),
                    data: serde_json::Value::Null,
                    success: false,
                    error: Some("already active".into()),
                },
                PiRpcEvent::AgentSettled { aborted: None },
            ]
            .map(|event| Ok(StreamItem::Event(event))),
        ),
        ..Default::default()
    };
    run(&mut stream);
    assert_eq!(
        stream.facts,
        [
            "connecting",
            "connected",
            "start",
            "running",
            "end",
            "done",
            "idle",
            "start settlement false",
            "successor settlement false",
            "disconnected",
            "removed",
            "stopped"
        ]
    );
    assert_eq!(
        stream.responses,
        [
            (Some("accepted".into()), true),
            (Some("rejected".into()), false)
        ]
    );
}

#[test]
fn settlement_cancellation_preserves_both_channel_attempts() {
    for aborted in [None, Some(false), Some(true)] {
        let mut stream = Stream {
            start_failure: true,
            input: VecDeque::from([Ok(StreamItem::Event(PiRpcEvent::AgentSettled { aborted }))]),
            ..Default::default()
        };
        run(&mut stream);
        assert_eq!(&stream.facts[2..4], ["done", "idle"]);
        let cancelled = aborted == Some(true);
        assert!(stream
            .facts
            .contains(&format!("start settlement {cancelled}")));
        assert!(stream
            .facts
            .contains(&format!("successor settlement {cancelled}")));
    }
}

#[test]
fn cancellation_boundary_and_failed_settlement_preserve_order_and_continue_cleanup() {
    let mut stream = Stream {
        start_failure: true,
        successor_failure: true,
        ..Default::default()
    };
    stream
        .input
        .push_back(Ok(StreamItem::Event(PiRpcEvent::Error {
            message: "transport failed".into(),
            is_context_overflow: false,
        })));
    run(&mut stream);
    assert_eq!(
        &stream.facts[..5],
        [
            "connecting",
            "connected",
            "transport failed",
            "error",
            "start settlement true"
        ]
    );
    assert!(stream.facts[5].contains("Automatic chain completion"));
    assert_eq!(stream.facts[7], "successor settlement true");
    assert!(stream.facts[8].contains("Successor release"));
    assert_eq!(&stream.facts[10..], ["disconnected", "removed", "stopped"]);
}

#[test]
fn stream_eof_and_read_failure_preserve_distinct_terminal_sequences() {
    let mut stream = Stream {
        eof: Some("unexpected EOF".into()),
        ..Default::default()
    };
    stream.input.push_back(Ok(StreamItem::Skip));
    run(&mut stream);
    assert_eq!(
        stream.facts,
        [
            "connecting",
            "connected",
            "unexpected EOF",
            "error",
            "disconnected",
            "removed",
            "stopped"
        ]
    );
    let mut stream = Stream::default();
    stream.input.push_back(Err("read failed".into()));
    run(&mut stream);
    assert_eq!(
        stream.facts,
        [
            "connecting",
            "connected",
            "Event loop error: read failed",
            "error",
            "removed",
            "stopped",
            "disconnected"
        ]
    );
}

#[test]
fn retry_compaction_and_assistant_failure_remain_facts_until_pi_settles() {
    let mut sink = Stream::default();
    for event in [
        PiRpcEvent::AssistantBoundary {
            message: serde_json::json!({"stopReason":"error"}),
            will_retry: true,
        },
        PiRpcEvent::TurnEnd,
        PiRpcEvent::CompactionEnd {
            reason: "overflow".into(),
            result: None,
            aborted: false,
            will_retry: false,
            error_message: Some("failed".into()),
        },
    ] {
        assert_eq!(project(event, &mut sink), None);
    }
    assert_eq!(sink.facts, ["activity", "activity", "activity"]);
}
