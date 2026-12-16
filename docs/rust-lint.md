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
spans by repository-relative file and lint, with a reason for each row. The
baseline is OS-independent: macOS and Linux enforce the same exact `count`,
and the checker refuses rows with `platforms`. Code compiled only on one OS
must stay lint-clean. Run the check on macOS and use the hosted Linux
`Rust checks` job to confirm parity; no local Linux setup is needed.

Fix new or increased findings rather than enlarging the baseline. When fixing
existing findings, lower the shared count or remove the row when it reaches
zero. A count that fell without a baseline update also fails.
`python3 scripts/check_rust_lint.py --candidates` prints sorted counts measured
on the current host with empty reasons; it does not edit the baseline.
