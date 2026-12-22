from __future__ import annotations

import subprocess
import sys
from pathlib import Path


class ChangeSizeError(RuntimeError):
    pass


def release_change_size(root: Path, previous_version: str) -> str:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/pivan-harness/runtime/agent"))
    try:
        from change_size_rules import MeasureError, format_character_delta, signed
        from pr_change_size import measure_commits
    finally:
        sys.path.pop(0)

    tag = f"v{previous_version}"
    try:
        record = measure_commits(root, f"refs/tags/{tag}", "HEAD")
    except (MeasureError, OSError, subprocess.SubprocessError) as exc:
        raise ChangeSizeError(
            f"cannot measure release change size from {tag} to HEAD; ensure the previous release tag is available locally ({exc})"
        ) from exc

    def row(label: str, counts: dict) -> str:
        lines = signed(counts["linesAdded"], counts["linesRemoved"])
        return f"| {label} | {counts['files']:,} | {lines} | {format_character_delta(counts)} |"

    return "\n".join([
        "### Change size", "",
        "| Category | Files | Lines (+/−) | Characters (+/−) |",
        "| --- | ---: | ---: | ---: |",
        *(row(category["label"], category) for category in record["categories"] if category["headline"]),
        row("**Total**", record["totals"]["headline"]),
        "",
        f"_Measured `{tag}` to `{record['mergeCommit'][:12]}`. Lockfiles / generated files are excluded._",
        "_Whitespace-only changes are ignored; characters exclude whitespace._",
        *(["_Figures are truncated and incomplete._"] if record["truncated"] else []),
        *(["_Repository change-size rules fell back to defaults._"] if record["fallback"]["used"] else []),
    ])


def render_release_body(version: str, asset: str, sha256: str, signing_status: str, notes: str) -> str:
    return f"""# Pivan {version}

## Install / download

- Download: `{asset}`
- Normal operator path: verify the checksum, then run `Install Pivan.pkg`.
- The unified installer installs `Pivan.app` to `/Applications/Pivan.app` and runs safe prerequisite setup in the same installer session.
- Verify checksum after download:

```bash
shasum -a 256 ~/Downloads/{asset}
```

`sha256: {sha256}`

Prerequisite setup logs to `/var/log/pivan-prerequisites.log`. GitHub auth, SSH keys, Pi auth/model setup, provider config, API keys, and workspace selection remain operator-owned post-install readiness steps.

## Signing / notarization status

{signing_status.strip()}

{notes}
""".rstrip() + "\n"
