use super::*;

fn sent(notice: Notice, id: &str) -> Sent {
    Sent {
        id: id.into(),
        notice,
        text: notice.render(),
    }
}

#[test]
fn notice_queue_projection_and_clear_keep_operator_input() {
    let mut state = Notices::default();
    let on = Notice::On;
    state.sent.push(sent(on, "notice"));
    let mut update = json!({"type":"queue_update","steering":[on.render(),"operator steer"],"followUp":["operator follow-up"]});
    state.observe(&mut update);
    assert_eq!(update["steering"], json!(["operator steer"]));
    let mut status = json!({"type":"response","command":"get_state","success":true,"data":{"pendingMessageCount":3}});
    state.observe(&mut status);
    assert_eq!(status["data"]["pendingMessageCount"], 2);
    let mut clear = json!({"type":"response","command":"clear_queue","success":true,"data":{"steering":[on.render(),"operator steer"],"followUp":["operator follow-up"]}});
    state.observe(&mut clear);
    assert_eq!(
        clear["data"],
        json!({"steering":["operator steer"],"followUp":["operator follow-up"]})
    );
    assert_eq!(
        Notice::pending(true, state.last_sent(), state.told, None),
        Some(on)
    );
}

#[test]
fn rejected_and_handled_commands_leave_the_current_state_pending() {
    let on = Notice::On;
    for (success, data) in [
        (false, Value::Null),
        (true, json!({"disposition":"handled"})),
    ] {
        let mut state = Notices::default();
        state.sent.push(sent(on, "notice"));
        state.observe(
            &mut json!({"type":"response","command":"steer","id":"other","success":false}),
        );
        assert_eq!(state.last_sent(), Some(true));
        state.observe(&mut json!({"type":"response","command":"steer","id":"notice","success":success,"data":data}));
        assert_eq!(
            Notice::pending(true, state.last_sent(), state.told, None),
            Some(on)
        );
    }
}
