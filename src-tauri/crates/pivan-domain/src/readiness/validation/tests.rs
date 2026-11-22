use super::ValidationEvaluation;

#[test]
fn transport_completion_is_not_validation_success_and_tail_is_character_bounded() {
    assert!(ValidationEvaluation {
        exit_code: Some(0),
        stdout: "",
        stderr: ""
    }
    .require_success()
    .is_ok());
    assert_eq!(
        ValidationEvaluation {
            exit_code: None,
            stdout: "",
            stderr: ""
        }
        .require_success()
        .unwrap_err(),
        "Malformed validation result: missing exitCode"
    );
    let stdout = "界".repeat(4001);
    let error = ValidationEvaluation {
        exit_code: Some(7),
        stdout: &stdout,
        stderr: "!",
    }
    .require_success()
    .unwrap_err();
    assert_eq!(
        error,
        format!("Harness validation exited with 7: {}!", "界".repeat(3999))
    );
}
