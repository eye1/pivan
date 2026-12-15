# Rust lint policy

Run `python3 scripts/check_rust_lint.py` from a prepared checkout. The hosted
`Rust checks` job and the local final `Rust clippy` stage use this same command.
The root `rust-toolchain.toml` pins Rust, Clippy and rustfmt. From the repository
root, `rustup toolchain install` installs the pinned tools. A toolchain upgrade
must remeasure the baseline on both macOS and Linux.

All workspace crates inherit the lint table in `src-tauri/Cargo.toml`.
Warnings outside the ratchet and hard-deny findings fail. The exemptions in
`src-tauri/clippy.toml` apply only to test code. The wrapper force-warns the
ratcheted lints so a source attribute cannot hide a finding.

[`scripts/rust-lint.json`](../scripts/rust-lint.json) records distinct primary
spans by repository-relative file and lint, with a reason for each row. When
macOS and Linux differ, `platforms` records both counts (including zero) and
`count` is their maximum for reporting. Each platform enforces its own exact
count. Fix new or increased findings rather than enlarging the baseline. When
existing findings are fixed, lower the affected counts and remove any row with
no findings on either platform. A count that fell without a baseline update
also fails. `python3 scripts/check_rust_lint.py --candidates` prints sorted counts
for the current platform with empty reasons; it does not edit the baseline.
