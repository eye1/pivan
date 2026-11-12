"""Stdlib-only actual CI job topology shared by Python and native fixtures."""

FRONTEND = ["Lint / Format / TS Build", "Frontend Tests (Vitest 1/3)",
            "Frontend Tests (Vitest 2/3)", "Frontend Tests (Vitest 3/3)", "Dead Code Check (knip)"]
RUST = ["Rust Build", "Rust Clippy", "Rust Tests", "Rust Format / Backend Guardrails"]
CONDITIONAL = ["Scaffold ownership", "Harness tooling (Linux)"]
CHECKS = ["Classify changed paths", "Release-note fragments", *FRONTEND, *RUST, *CONDITIONAL]


def job(name, conclusion="success"):
    return {"name": name, "status": "completed", "conclusion": conclusion, "detailsUrl": None}
