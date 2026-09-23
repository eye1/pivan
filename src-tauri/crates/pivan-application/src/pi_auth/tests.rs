use super::*;
use std::cell::{Cell, RefCell};

struct Batch {
    ok: bool,
    malformed: bool,
    failed: bool,
}
impl Transport for Batch {
    fn execute(&self, request: Request<'_>) -> Result<Reply, String> {
        if self.failed {
            return Err("transport failed".into());
        }
        if let Request::Login(input) = request {
            assert_eq!(input.provider_id, "fixture");
            assert_eq!(input.secret, Some("synthetic-secret"));
        }
        Ok(Reply {
            ok: self.ok,
            provider_id: Some("fixture".into()),
            provider_name: None,
            message: None,
            error: None,
            events: vec![serde_json::json!({"type":"prompt"})],
            providers: if self.malformed {
                Err("malformed providers".into())
            } else {
                Ok(vec![])
            },
        })
    }
}
fn input() -> Login<'static> {
    Login {
        provider_id: "fixture",
        method: "unknown-method",
        secret: Some("synthetic-secret"),
    }
}

#[test]
fn operation_outcomes_preserve_failure_defaults_and_provider_decode_asymmetry() {
    let mut batch = Batch {
        ok: false,
        malformed: true,
        failed: false,
    };
    assert_eq!(list(&batch).unwrap_err(), "malformed providers");
    let failure = login(&batch, input()).unwrap();
    assert!(!failure.ok);
    assert_eq!(failure.message, "Login failed");
    assert!(failure.provider_id.is_none());
    assert_eq!(failure.events.len(), 1);
    assert_eq!(logout(&batch, "fixture").unwrap().message, "Logout failed");
    batch.ok = true;
    let result = login(&batch, input()).unwrap();
    assert!(result.ok);
    assert!(result.providers.is_empty());
    assert_eq!(result.message, "Login complete");
    assert_eq!(
        logout(&batch, "fixture").unwrap().message,
        "Logout complete"
    );
    batch.malformed = false;
    batch.ok = false;
    assert!(list(&batch).unwrap().providers.is_empty());
    batch.failed = true;
    assert_eq!(login(&batch, input()).unwrap_err(), "transport failed");
    assert_eq!(logout(&batch, "fixture").unwrap_err(), "transport failed");
    assert_eq!(list(&batch).unwrap_err(), "transport failed");
}

struct Launcher {
    generated: Cell<usize>,
    ids: RefCell<Vec<String>>,
    fail: bool,
}
impl Launch for Launcher {
    fn fresh_id(&self) -> String {
        self.generated.set(self.generated.get() + 1);
        "generated".into()
    }
    fn start(&self, operation_id: &str, login: Login<'_>) -> Result<(), String> {
        assert_eq!(login.secret, Some("synthetic-secret"));
        self.ids.borrow_mut().push(operation_id.into());
        if self.fail {
            Err("launch failed".into())
        } else {
            Ok(())
        }
    }
}
#[test]
fn correlation_is_sanitized_and_generated_lazily_without_new_duplicate_policy() {
    let mut launch = Launcher {
        generated: Cell::new(0),
        ids: RefCell::new(vec![]),
        fail: false,
    };
    for _ in 0..2 {
        assert_eq!(
            start_login(&launch, Some("id /雪-1_".into()), input())
                .unwrap()
                .operation_id,
            "id-1_"
        );
    }
    assert_eq!(launch.generated.get(), 0);
    assert_eq!(
        start_login(&launch, Some("x".repeat(90)), input())
            .unwrap()
            .operation_id
            .len(),
        80
    );
    assert_eq!(
        start_login(&launch, Some("/雪".into()), input())
            .unwrap()
            .operation_id,
        "generated"
    );
    assert_eq!(launch.generated.get(), 1);
    launch.fail = true;
    assert_eq!(
        start_login(&launch, None, input()).unwrap_err(),
        "launch failed"
    );
}

#[derive(Default)]
struct Fixture {
    present: Cell<bool>,
    broken: Cell<bool>,
    effects: RefCell<Vec<String>>,
    events: RefCell<Vec<Value>>,
}
struct Operation<'a>(&'a Fixture);
impl RunningOperation for Operation<'_> {
    fn respond(&self, id: &str, value: &str) -> Result<(), String> {
        // Correlation is transported unchanged, not validated against a cached prompt.
        assert_eq!(id, "stale");
        assert_eq!(value, "synthetic-secret");
        self.0.effects.borrow_mut().push("respond".into());
        Err("write failed".into())
    }
    fn cancel(&self) {
        assert!(!self.0.present.get());
        self.0.effects.borrow_mut().push("cancel".into());
    }
}
impl<'a> Registry for &'a Fixture {
    type Operation = Operation<'a>;
    fn get(&self, _: &str) -> Result<Option<Self::Operation>, String> {
        if self.broken.get() {
            return Err("registry unavailable".into());
        }
        Ok(self.present.get().then_some(Operation(self)))
    }
    fn remove(&self, id: &str) -> Result<Option<Self::Operation>, String> {
        let op = self.get(id)?;
        self.present.set(false);
        self.effects.borrow_mut().push("remove".into());
        Ok(op)
    }
}
impl Events for Fixture {
    fn emit(&self, id: &str, event: Value) {
        assert_eq!(id, "op");
        self.effects.borrow_mut().push("emit".into());
        self.events.borrow_mut().push(event);
    }
}
#[test]
fn response_and_cancel_preserve_registry_errors_order_and_absent_noop_event() {
    let fixture = Fixture::default();
    assert_eq!(
        respond_prompt(&&fixture, "op", "stale", "synthetic-secret").unwrap_err(),
        "Pi auth operation is no longer running."
    );
    fixture.present.set(true);
    assert_eq!(
        respond_prompt(&&fixture, "op", "stale", "synthetic-secret").unwrap_err(),
        "write failed"
    );
    fixture.effects.borrow_mut().clear();
    cancel(&&fixture, &fixture, "op").unwrap();
    assert_eq!(*fixture.effects.borrow(), ["remove", "cancel", "emit"]);
    cancel(&&fixture, &fixture, "op").unwrap();
    assert_eq!(fixture.events.borrow().len(), 2);
    assert_eq!(fixture.events.borrow()[0]["type"], "cancelled");
    fixture.broken.set(true);
    assert_eq!(
        cancel(&&fixture, &fixture, "op").unwrap_err(),
        "registry unavailable"
    );
    assert_eq!(fixture.events.borrow().len(), 2);
}

struct InputStream<'a> {
    records: std::vec::IntoIter<Record>,
    fixture: &'a Fixture,
}
impl Stream for InputStream<'_> {
    fn next(&mut self) -> Option<Record> {
        self.records.next()
    }
    fn wait(&mut self) {
        self.fixture.effects.borrow_mut().push("wait".into());
    }
    fn remove(&mut self, _: &str) {
        self.fixture.effects.borrow_mut().push("remove".into());
    }
    fn failure_detail(&self) -> String {
        "exited without result".into()
    }
}
#[test]
fn stream_preserves_result_order_wait_cleanup_and_missing_result_failure() {
    let fixture = Fixture::default();
    let records = vec![
        Record::Event(serde_json::json!({"type":"prompt"})),
        Record::Result(
            serde_json::json!({"type":"failed","message":"Timed out waiting for provider authentication"}),
        ),
    ];
    run(
        &mut InputStream {
            records: records.into_iter(),
            fixture: &fixture,
        },
        &fixture,
        "op",
    );
    assert_eq!(
        *fixture.effects.borrow(),
        ["emit", "emit", "wait", "remove"]
    );
    assert_eq!(fixture.events.borrow().len(), 2);
    fixture.effects.borrow_mut().clear();
    run(
        &mut InputStream {
            records: vec![].into_iter(),
            fixture: &fixture,
        },
        &fixture,
        "op",
    );
    assert_eq!(*fixture.effects.borrow(), ["wait", "remove", "emit"]);
    assert_eq!(
        fixture.events.borrow()[2]["message"],
        "exited without result"
    );
}

struct DroppedEvents;
impl Events for DroppedEvents {
    fn emit(&self, _: &str, _: Value) {}
}
#[test]
fn failed_event_delivery_does_not_suppress_worker_cleanup() {
    let fixture = Fixture::default();
    run(
        &mut InputStream {
            records: vec![Record::Result(serde_json::json!({"type":"complete"}))].into_iter(),
            fixture: &fixture,
        },
        &DroppedEvents,
        "op",
    );
    assert_eq!(*fixture.effects.borrow(), ["wait", "remove"]);
}
