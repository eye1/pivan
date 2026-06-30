#!/usr/bin/env python3
"""RepoHub full-release helper.

Automates the repetitive parts of the documented release flow while keeping
publication actions behind an explicit --execute flag.
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from datetime import date
from typing import Iterable

CATEGORIES = ["Added", "Changed", "Fixed", "Removed", "Security", "Internal"]
APP_NAME = "RepoHub GUI.app"


@dataclass(frozen=True)
class Fragment:
    path: pathlib.Path
    task: str
    category: str
    required: bool
    body: str


class ReleaseError(RuntimeError):
    pass


def repo_root() -> pathlib.Path:
    return pathlib.Path(__file__).resolve().parents[1]


def run(args: list[str], *, cwd: pathlib.Path, capture: bool = False) -> str:
    kwargs = {
        "cwd": str(cwd),
        "text": True,
        "check": True,
    }
    if capture:
        kwargs["stdout"] = subprocess.PIPE
    result = subprocess.run(args, **kwargs)  # noqa: S603 - intentional CLI helper
    return result.stdout if capture else ""


def git_clean(root: pathlib.Path) -> bool:
    return run(["git", "status", "--porcelain"], cwd=root, capture=True).strip() == ""


def current_branch(root: pathlib.Path) -> str:
    return run(["git", "branch", "--show-current"], cwd=root, capture=True).strip()


def current_version(root: pathlib.Path) -> str:
    return json.loads((root / "package.json").read_text())["version"]


def write_json(path: pathlib.Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2) + "\n")


def update_version_files(root: pathlib.Path, version: str) -> None:
    for rel in ["package.json", "package-lock.json", "src-tauri/tauri.conf.json"]:
        path = root / rel
        data = json.loads(path.read_text())
        data["version"] = version
        if rel == "package-lock.json" and isinstance(data.get("packages"), dict):
            data["packages"].setdefault("", {})["version"] = version
        write_json(path, data)

    cargo_toml = root / "src-tauri/Cargo.toml"
    text = cargo_toml.read_text()
    text = re.sub(r'(?m)^(version\s*=\s*)"[^"]+"', rf'\1"{version}"', text, count=1)
    cargo_toml.write_text(text)

    cargo_lock = root / "src-tauri/Cargo.lock"
    lines = cargo_lock.read_text().splitlines()
    in_repohub = False
    for index, line in enumerate(lines):
        if line == "[[package]]":
            in_repohub = False
        elif line == 'name = "repohub-gui"':
            in_repohub = True
        elif in_repohub and line.startswith('version = "'):
            lines[index] = f'version = "{version}"'
            break
    cargo_lock.write_text("\n".join(lines) + "\n")


def parse_front_matter(text: str) -> tuple[dict[str, str], str]:
    if not text.startswith("---\n"):
        raise ReleaseError("fragment missing front matter")
    end = text.find("\n---\n", 4)
    if end == -1:
        raise ReleaseError("fragment front matter not closed")
    raw = text[4:end]
    body = text[end + len("\n---\n") :].strip()
    meta: dict[str, str] = {}
    for line in raw.splitlines():
        if not line.strip():
            continue
        if ":" not in line:
            raise ReleaseError(f"invalid front matter line: {line}")
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip().strip('"')
    return meta, body


def read_fragments(root: pathlib.Path) -> list[Fragment]:
    fragments: list[Fragment] = []
    for path in sorted((root / "release-notes/unreleased").glob("*.md")):
        meta, body = parse_front_matter(path.read_text())
        required = meta.get("release_note_required", "false").lower() == "true"
        category = meta.get("category", "")
        if category not in CATEGORIES:
            raise ReleaseError(f"{path}: invalid category {category!r}")
        fragments.append(
            Fragment(
                path=path,
                task=meta.get("task", path.stem.split("-", 1)[0]),
                category=category,
                required=required,
                body=body,
            )
        )
    return fragments


def collected_markdown(fragments: Iterable[Fragment]) -> str:
    by_category: dict[str, list[Fragment]] = {category: [] for category in CATEGORIES}
    for fragment in fragments:
        if fragment.required:
            by_category[fragment.category].append(fragment)

    parts: list[str] = []
    for category in CATEGORIES:
        entries = by_category[category]
        if not entries:
            continue
        parts.append(f"### {category}\n")
        for fragment in entries:
            parts.append(fragment.body.strip() + "\n")
    return "\n".join(parts).strip()


def empty_unreleased() -> str:
    lines = [
        "## Unreleased",
        "",
        "Use this section for changes that have already been promoted into the published changelog but have not shipped in a dated version yet. New feature/task branches should add fragments under `release-notes/unreleased/` instead of adding bullets here. When cutting a release, validate/copy pending fragments, move applicable bullets under `## x.y.z — YYYY-MM-DD`, update the app version metadata, delete consumed fragments, and leave empty category headings under `Unreleased`.",
        "",
    ]
    for category in CATEGORIES:
        lines.extend([f"### {category}", ""])
    return "\n".join(lines).rstrip()


def release_cut_entry(task: str, version: str) -> str:
    return (
        f"- {task} — Cut RepoHub `{version}` with synchronized app/package/Tauri/Cargo metadata, "
        "promoted release notes, and a streamlined release handoff.\n"
        "  - Technical: promotes pending release-note fragments into the published changelog, clears consumed fragments, validates version consistency, and prepares the canonical release asset/checksum flow.\n"
        "  - Risk/Migration: release signing/notarization status must still be recorded in the GitHub release body."
    )


def insert_release_cut_entry(section: str, entry: str) -> str:
    marker = "### Changed\n"
    if marker in section:
        return section.replace(marker, marker + "\n" + entry + "\n\n", 1)
    return (section.rstrip() + "\n\n### Changed\n\n" + entry + "\n").strip()


def promote_release_notes(root: pathlib.Path, version: str, task: str, release_date: str) -> int:
    fragments = read_fragments(root)
    required = [fragment for fragment in fragments if fragment.required]
    section = collected_markdown(required)
    section = insert_release_cut_entry(section, release_cut_entry(task, version))

    release_notes = root / "RELEASE_NOTES.md"
    text = release_notes.read_text()
    text = re.sub(r"\*\*Current app version:\*\* [^\n]+", f"**Current app version:** {version}", text, count=1)
    start = text.index("## Unreleased")
    next_release = text.find("\n\n## ", start + 1)
    if next_release == -1:
        next_release = len(text)
    replacement = empty_unreleased() + f"\n\n\n## {version} — {release_date}\n\n{section.strip()}\n"
    release_notes.write_text(text[:start] + replacement + text[next_release:])

    for fragment in required:
        fragment.path.unlink()
    return len(required)


def release_section(root: pathlib.Path, version: str) -> str:
    text = (root / "RELEASE_NOTES.md").read_text()
    marker = f"## {version}"
    start = text.index(marker)
    end = text.find("\n\n## ", start + 1)
    if end == -1:
        end = len(text)
    return text[start:end].strip()


def release_body(root: pathlib.Path, version: str, asset: str, sha256: str, signing_status: str) -> str:
    return f"""# RepoHub {version}

## Install / download

- Download: `{asset}`
- Normal operator path: verify the checksum, then run `Install RepoHub.pkg`.
- The unified installer installs `RepoHub GUI.app` to `/Applications/RepoHub GUI.app` and runs safe prerequisite setup in the same installer session.
- Verify checksum after download:

```bash
shasum -a 256 ~/Downloads/{asset}
```

`sha256: {sha256}`

Prerequisite setup logs to `/var/log/repohub-prerequisites.log`. GitHub auth, SSH keys, Pi auth/model setup, provider config, API keys, and workspace selection remain operator-owned post-install readiness steps.

## Signing / notarization status

{signing_status.strip()}

{release_section(root, version)}
""".rstrip() + "\n"


def command_cut(args: argparse.Namespace) -> int:
    root = repo_root()
    run([sys.executable, "scripts/collect_release_note_fragments.py", "--check"], cwd=root)
    fragments = read_fragments(root)
    required_count = sum(1 for fragment in fragments if fragment.required)
    print(f"Release cut: {current_version(root)} -> {args.version}")
    print(f"Required fragments: {required_count}")
    if not args.execute:
        print("Dry run only. Re-run with --execute to modify version files and RELEASE_NOTES.md.")
        return 0
    if not git_clean(root):
        raise ReleaseError("working tree must be clean before release cut")
    update_version_files(root, args.version)
    consumed = promote_release_notes(root, args.version, args.task, args.date)
    run(["npm", "run", "version:check"], cwd=root)
    run([sys.executable, "scripts/collect_release_note_fragments.py", "--check"], cwd=root)
    print(f"✅ release cut applied for {args.version}; consumed {consumed} required fragments")
    return 0


def command_body(args: argparse.Namespace) -> int:
    root = repo_root()
    body = release_body(root, args.version, args.asset, args.sha256, args.signing_status)
    if args.output:
        pathlib.Path(args.output).write_text(body)
        print(f"Wrote {args.output}")
    else:
        print(body, end="")
    return 0


def package_release(root: pathlib.Path, args: argparse.Namespace) -> pathlib.Path:
    command = ["scripts/package-unified-installer-pkg.sh"]
    if args.sign:
        command.extend(["--sign-app", args.sign])
    if args.sign_installer:
        command.extend(["--sign-installer", args.sign_installer])
    if args.no_sign:
        command.append("--no-sign")
    run(command, cwd=root)
    arch = "aarch64" if os.uname().machine == "arm64" else os.uname().machine
    return root / "src-tauri/target/release/bundle/pkg" / f"Install.RepoHub_{args.version}_{arch}.pkg"


def command_publish(args: argparse.Namespace) -> int:
    root = repo_root()
    tag = args.tag or f"v{args.version}"
    if current_version(root) != args.version:
        raise ReleaseError(f"package.json version is {current_version(root)}, expected {args.version}")

    arch = "aarch64" if os.uname().machine == "arm64" else os.uname().machine
    asset_name = f"Install.RepoHub_{args.version}_{arch}.pkg"
    signing_status = args.signing_status or (
        "- App signed with the configured application signing identity when provided.\n"
        "- Installer signed with the configured installer signing identity when provided.\n"
        "- Not notarized unless the packaging/signing setup performed notarization separately. Public no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling."
    )

    if not args.execute:
        print("Dry run only. Re-run with --execute from clean main to package, tag, and publish.")
        print(f"Would require branch {args.base}; current branch is {current_branch(root)}")
        print(f"Would package unified installer {asset_name}")
        print(f"Would create/push tag {tag}")
        print(f"Would create GitHub release in {args.repo}")
        return 0

    if current_branch(root) != args.base:
        raise ReleaseError(f"publish must run from {args.base}; current branch is {current_branch(root)}")
    if not git_clean(root):
        raise ReleaseError("working tree must be clean before publish")

    asset_path = package_release(root, args)
    if not asset_path.exists():
        raise ReleaseError(f"expected unified installer PKG not found: {asset_path}")
    sha256 = run(["shasum", "-a", "256", str(asset_path)], cwd=root, capture=True).split()[0]
    body_path = root / "tmp" / f"release-{args.version}.md"
    body_path.parent.mkdir(parents=True, exist_ok=True)
    body_path.write_text(release_body(root, args.version, asset_name, sha256, signing_status))

    head = run(["git", "rev-parse", "HEAD"], cwd=root, capture=True).strip()
    run(["git", "tag", "-a", tag, "-m", f"RepoHub {args.version}", head], cwd=root)
    run(["git", "push", "origin", tag], cwd=root)
    run(
        [
            "gh",
            "release",
            "create",
            tag,
            str(asset_path),
            "--repo",
            args.repo,
            "--title",
            f"RepoHub {args.version}",
            "--notes-file",
            str(body_path),
        ],
        cwd=root,
    )
    latest = run(["gh", "api", f"repos/{args.repo}/releases/latest", "--jq", ".tag_name"], cwd=root, capture=True).strip()
    if latest != tag:
        raise ReleaseError(f"latest release is {latest}, expected {tag}")
    print(f"✅ published {tag}; asset={asset_name}; sha256={sha256}")
    return 0


def command_self_test(_: argparse.Namespace) -> int:
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp)
        shutil.copytree(repo_root() / "release-notes", root / "release-notes")
        (root / "RELEASE_NOTES.md").write_text(
            "# Release Notes\n\n**Current app version:** 0.1.0\n\n" + empty_unreleased() + "\n\n## 0.1.0 — 2026-01-01\n\n### Changed\n\n- Old.\n"
        )
        frag_dir = root / "release-notes/unreleased"
        shutil.rmtree(frag_dir)
        frag_dir.mkdir(parents=True)
        (frag_dir / "T999-example.md").write_text(
            "---\ntask: T999\npr: pending\ncategory: Fixed\nrelease_note_required: true\n---\n- T999 — Fixed an example.\n"
        )
        consumed = promote_release_notes(root, "0.1.1", "T998", "2026-01-02")
        assert consumed == 1
        text = (root / "RELEASE_NOTES.md").read_text()
        assert "**Current app version:** 0.1.1" in text
        assert "## 0.1.1 — 2026-01-02" in text
        assert "T999 — Fixed an example" in text
        assert "T998 — Cut RepoHub `0.1.1`" in text
        assert not list(frag_dir.glob("*.md"))
        body = release_body(root, "0.1.1", "Install.RepoHub_0.1.1_aarch64.pkg", "abc123", "- App signed.\n- Installer signed.\n- Not notarized.")
        assert "sha256: abc123" in body
        assert "Install.RepoHub_0.1.1_aarch64.pkg" in body
        assert "Install RepoHub.pkg" in body
    print("✅ release_full.py self-test passed")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Automate RepoHub full-release mechanics")
    sub = parser.add_subparsers(dest="command", required=True)

    cut = sub.add_parser("cut", help="Apply version metadata and release-note promotion")
    cut.add_argument("--version", required=True)
    cut.add_argument("--task", required=True, help="Release task ID, e.g. T366")
    cut.add_argument("--date", default=date.today().isoformat())
    cut.add_argument("--execute", action="store_true", help="Actually modify files")
    cut.set_defaults(func=command_cut)

    body = sub.add_parser("release-body", help="Generate a GitHub release body from RELEASE_NOTES.md")
    body.add_argument("--version", required=True)
    body.add_argument("--asset", required=True)
    body.add_argument("--sha256", required=True)
    body.add_argument("--signing-status", required=True)
    body.add_argument("--output")
    body.set_defaults(func=command_body)

    publish = sub.add_parser("publish", help="Package unified installer PKG, tag, and create GitHub release")
    publish.add_argument("--version", required=True)
    publish.add_argument("--repo", default="spletnik/repohub-gui")
    publish.add_argument("--base", default="main")
    publish.add_argument("--tag")
    sign_group = publish.add_mutually_exclusive_group()
    sign_group.add_argument("--sign", help="Application signing identity passed to package-unified-installer-pkg.sh --sign-app")
    sign_group.add_argument("--no-sign", action="store_true")
    publish.add_argument("--sign-installer", help="Installer signing identity passed to package-unified-installer-pkg.sh --sign-installer")
    publish.add_argument("--signing-status")
    publish.add_argument("--execute", action="store_true", help="Actually package, tag, and publish")
    publish.set_defaults(func=command_publish)

    self_test = sub.add_parser("self-test", help="Run pure-function regression checks")
    self_test.set_defaults(func=command_self_test)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except (ReleaseError, subprocess.CalledProcessError) as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
