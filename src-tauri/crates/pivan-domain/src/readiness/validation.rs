//! A completed helper evaluation is not necessarily successful validation.
//! Wire decoding/correlation/effect allowlists remain the native adapter's job.
pub struct ValidationEvaluation<'a> {
    pub exit_code: Option<i64>,
    pub stdout: &'a str,
    pub stderr: &'a str,
}

impl ValidationEvaluation<'_> {
    pub fn require_success(&self) -> Result<(), String> {
        match self.exit_code {
            Some(0) => Ok(()),
            Some(code) => {
                let output = format!("{}{}", self.stdout, self.stderr);
                let tail: String = output
                    .chars()
                    .rev()
                    .take(4000)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect();
                Err(format!("Harness validation exited with {code}: {tail}"))
            }
            None => Err("Malformed validation result: missing exitCode".to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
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
}
