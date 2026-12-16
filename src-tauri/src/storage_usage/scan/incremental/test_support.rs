use super::*;

impl From<[Category; 6]> for Cycle {
    fn from(rows: [Category; 6]) -> Self {
        Self {
            rows: rows.into(),
            stage: "complete",
            cause: "complete",
            steps: 0,
            covered_steps: 0,
            shared_inodes: 0,
            unresolved_shared: 0,
            outcome: "success",
            churn_observed: false,
            refresh: None,
        }
    }
}
