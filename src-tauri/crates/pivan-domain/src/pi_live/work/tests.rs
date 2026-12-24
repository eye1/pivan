use super::*;

#[test]
fn request_completion_is_correlated_and_does_not_finish_other_work() {
    let mut work = Work::default();
    work.command(&serde_json::json!({"type":"bash", "id":"one"}));
    work.command(&serde_json::json!({"type":"prompt", "id":"two"}));
    assert!(!work.observe(
        &serde_json::json!({"type":"response", "command":"bash", "id":"other", "success":false})
    ));
    assert!(work.observe(
        &serde_json::json!({"type":"response", "command":"prompt", "id":"two", "success":false})
    ));
    assert!(work.unfinished(false));
    assert!(!work.observe(
        &serde_json::json!({"type":"response", "command":"bash", "id":"one", "success":true})
    ));
    assert!(!work.unfinished(false));
}

#[test]
fn an_older_rejected_prompt_does_not_clear_a_running_turn() {
    let mut work = Work::default();
    work.command(&serde_json::json!({"type":"prompt", "id":"one"}));
    work.observe(&serde_json::json!({"type":"agent_start"}));
    assert!(work.observe(
        &serde_json::json!({"type":"response", "command":"prompt", "id":"one", "success":false})
    ));
    assert!(work.unfinished(false));
    work.observe(&serde_json::json!({"type":"agent_settled"}));
    assert!(!work.unfinished(false));
}

#[test]
fn a_reply_question_persists_past_settlement_until_the_next_run_starts() {
    for text in [
        "```json\n{\"type\":\"pivan-questionnaire\",\"questions\":[{\"prompt\":\"Which?\",\"options\":[\"A\"]}]}\n```",
        "```json\n{\"type\":\"pivan-replies\",\"replies\":[\"Shorten it\",\"Remove the section\"]}\n```",
    ] {
        let mut work = Work::default();
        work.observe(&serde_json::json!({"type":"agent_start"}));
        work.observe(&serde_json::json!({"type":"message_end", "message":{"role":"user", "content":[{"type":"text", "text":text}]}}));
        assert!(!work.operator_reply_pending(), "operator text is not a question");
        work.observe(&serde_json::json!({"type":"agent_end", "messages":[{"role":"assistant", "content":[{"type":"text", "text":text}]}]}));
        work.observe(&serde_json::json!({"type":"agent_settled"}));
        assert!(work.operator_reply_pending(), "{text}");
        assert!(!work.unfinished(false));
        work.command(&serde_json::json!({"type":"prompt"}));
        work.observe(&serde_json::json!({"type":"response", "command":"prompt", "success":true, "data":{"disposition":"started"}}));
        assert!(work.operator_reply_pending(), "{text}");
        work.observe(&serde_json::json!({"type":"agent_start"}));
        assert!(!work.operator_reply_pending(), "{text}");
        assert!(work.unfinished(false));
    }
}
