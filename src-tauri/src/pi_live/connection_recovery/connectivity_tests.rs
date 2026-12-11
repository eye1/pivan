use super::*;
use serde_json::json;
use std::cell::RefCell;

#[test]
fn provider_hosts_come_only_from_the_bound_model_or_the_claude_upstream_default() {
    assert_eq!(
        model_host(&json!({"provider":"claude-code"})).as_deref(),
        Some("api.anthropic.com")
    );
    assert_eq!(
        model_host(&json!({"provider":"claude-code", "baseUrl":"process://claude-code"}))
            .as_deref(),
        Some("api.anthropic.com")
    );
    assert_eq!(model_host(&json!({"provider":"custom", "baseUrl":"https://token@API.Example.com:8443/path?key=hidden"})).as_deref(), Some("api.example.com"));
    for url in [
        "http://localhost:9000",
        "http://127.0.0.1",
        "https://[::1]",
        "https://gateway.local.",
        "http://gateway.internal",
        "http://intranet",
        "file:///api.example.com",
    ] {
        assert_eq!(
            model_host(&json!({"provider":"claude-code", "baseUrl":url})),
            None,
            "{url}"
        );
    }
    assert_eq!(model_host(&json!({"provider":"openai"})), None);
}

#[test]
fn scheduler_shares_one_lookup_per_host_spans_long_outages_and_resets_only_on_events() {
    let mut probes = Probes::default();
    let calls = RefCell::new(Vec::new());
    let resolve = |host: &str| {
        calls.borrow_mut().push(host.to_owned());
        host == "b.example.com"
    };
    let mut successes = Vec::new();
    let hosts = ["a.example.com", "a.example.com", "b.example.com"];
    probes.update(0, 0, hosts);
    for stamp in [
        14_999, 15_000, 44_999, 45_000, 105_000, 225_000, 465_000, 765_000, 1_065_000,
    ] {
        probes.update(stamp, 0, hosts);
        probes.run_due(stamp, resolve, |host| successes.push(host.to_owned()));
    }
    assert_eq!(calls.borrow().len(), 14);
    assert_eq!(successes, vec!["b.example.com"; 7]);
    assert_eq!(probes.next(), Some(1_365_000));
    probes.update(1_065_100, 1, ["a.example.com"]);
    assert_eq!(probes.next(), Some(1_080_100));
    probes.update(1_065_101, 1, []);
    probes.run_due(
        2_000_000,
        |_| panic!("a lookup without a waiting session"),
        |_| {},
    );
    assert_eq!(probes.next(), None);
}
