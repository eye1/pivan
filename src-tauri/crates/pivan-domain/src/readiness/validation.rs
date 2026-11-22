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
mod tests;
