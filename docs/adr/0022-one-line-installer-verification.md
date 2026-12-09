# 0022. The one-line installer runs only after download and checks a published sidecar

## Context

The install command streams a Bash script from `main`. Bash can execute complete commands from a truncated download, and the installer ultimately writes system files with elevated privileges.

## Decision

Keep install work inside functions and invoke `main` only on the last line. Select the PKG from the repository’s release metadata and check it against the matching `.sha256` asset before invoking `sudo`. Do not substitute GitHub’s asset digest or a value from the release notes when the sidecar is missing or invalid.

## Consequences

A download cut short before the final call performs no installation work. Releases must publish the sidecar alongside the PKG, or one-line installation stops before requesting privileges. The served script and release remain the trust roots; the checksum detects an incomplete or mismatched download, not a compromise of both assets.

## Code location

- `install.sh` — `main`, `select_download`, `verify_package`
