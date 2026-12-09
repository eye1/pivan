#!/usr/bin/env python3

from __future__ import annotations

import argparse
import hashlib
import json
import plistlib
import os
import pathlib
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from datetime import date
from typing import Any, Iterable

CATEGORIES = ["Added", "Changed", "Fixed", "Removed", "Security", "Internal"]
RELEASES_DIR = pathlib.Path("release-notes/releases")
VERSION_HEADING_PATTERN = re.compile(r"^## (?P<version>\d+\.\d+\.\d+) — (?P<date>\d{4}-\d{2}-\d{2})$", re.MULTILINE)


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
    in_pivan = False
    for index, line in enumerate(lines):
        if line == "[[package]]":
            in_pivan = False
        elif line == 'name = "pivan"':
            in_pivan = True
        elif in_pivan and line.startswith('version = "'):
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
        "Use this section for changes that have already been promoted into the published changelog but have not shipped in a dated version yet. New feature/task branches should add fragments under `release-notes/unreleased/` instead of adding bullets here. When cutting a release, validate/copy pending fragments, write the dated version notes to `release-notes/releases/x.y.z.md`, update the app version metadata, delete consumed fragments, refresh the published release links below, and leave empty category headings under `Unreleased`.",
        "",
    ]
    for category in CATEGORIES:
        lines.extend([f"### {category}", ""])
    return "\n".join(lines).rstrip()


def release_file_path(root: pathlib.Path, version: str) -> pathlib.Path:
    return root / RELEASES_DIR / f"{version}.md"


def version_sort_key(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def release_file_metadata(path: pathlib.Path) -> tuple[str, str]:
    match = VERSION_HEADING_PATTERN.search(path.read_text())
    if not match:
        raise ReleaseError(f"{path}: missing version heading")
    return match.group("version"), match.group("date")


def published_release_entries(root: pathlib.Path) -> list[tuple[str, str, pathlib.Path]]:
    releases_dir = root / RELEASES_DIR
    if not releases_dir.exists():
        return []
    entries = [(version, release_date, path) for path in releases_dir.glob("*.md") for version, release_date in [release_file_metadata(path)]]
    return sorted(entries, key=lambda entry: version_sort_key(entry[0]), reverse=True)


def release_notes_index(root: pathlib.Path, current_app_version: str) -> str:
    lines = [
        "# Release Notes",
        "",
        "Pivan keeps this file as the lightweight published release-note index and current-cycle entry point. Feature branches add task-time entries as separate files under `release-notes/unreleased/`; release-cut work validates and promotes those fragments into one file per shipped version under `release-notes/releases/` so agents can open this index without reading all historical bodies.",
        "",
        f"**Current app version:** {current_app_version}",
        "**Version source of truth:** `package.json` `version`, mirrored into `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and checked by `npm run version:check`.",
        "",
        empty_unreleased(),
        "",
        "",
        "## Published releases",
        "",
    ]
    entries = published_release_entries(root)
    if entries:
        for version, release_date, path in entries:
            rel = path.relative_to(root).as_posix()
            lines.append(f"- [{version} — {release_date}]({rel})")
    else:
        lines.append("- _No published releases yet._")
    lines.extend(
        [
            "",
            "## Entry format",
            "",
            "Use the most specific heading that applies (`Added`, `Changed`, `Fixed`, `Removed`, `Security`, or `Internal`). Keep each bullet concise and operator-facing first:",
            "",
            "```markdown",
            "- T0123 / PR #45 — Operator-facing summary.",
            "  - Technical: implementation detail useful to maintainers, if relevant.",
            "  - Risk/Migration: required operator action, compatibility concern, or rollback note, if relevant.",
            "```",
            "",
            "## When a task needs an entry",
            "",
            "Add a release-note fragment for changes that affect operators, users, install/build behavior, app workflow, task lifecycle behavior, persistence, integration contracts, public docs, or repo operation. Use `release-notes/unreleased/TNNN-short-slug.md`; release-cut work promotes reviewed fragments into the appropriate per-version file and refreshes this index.",
            "",
            "A task can record “no release note needed” in its checklist/trace instead of editing this file when the change is only tests, refactoring with no behavior change, chores with no repo-operation impact, or an abandoned/experimental change that does not ship.",
            "",
            "Multi-repo tasks update each affected repo’s release notes independently. If only one repo has a shippable/operator-facing change, only that repo needs an entry.",
        ]
    )
    return "\n".join(lines).rstrip() + "\n"


def promote_release_notes(root: pathlib.Path, version: str, task: str, release_date: str) -> int:
    fragments = read_fragments(root)
    required = [fragment for fragment in fragments if fragment.required]
    section = collected_markdown(required) or "_No release-note changes in this version._"

    release_path = release_file_path(root, version)
    if release_path.exists():
        raise ReleaseError(f"release notes already exist for {version}: {release_path}")
    release_path.parent.mkdir(parents=True, exist_ok=True)
    release_path.write_text(f"## {version} — {release_date}\n\n{section.strip()}\n")
    (root / "RELEASE_NOTES.md").write_text(release_notes_index(root, version))

    for fragment in required:
        fragment.path.unlink()
    return len(required)


def release_section(root: pathlib.Path, version: str) -> str:
    release_path = release_file_path(root, version)
    if release_path.exists():
        return release_path.read_text().strip()

    text = (root / "RELEASE_NOTES.md").read_text()
    marker = f"## {version} —"
    start = text.find(marker)
    if start == -1:
        raise ReleaseError(f"release notes for {version} not found in {release_path}")
    end = text.find("\n\n## ", start + 1)
    if end == -1:
        end = len(text)
    return text[start:end].strip()


def release_body(root: pathlib.Path, version: str, asset: str, sha256: str, signing_status: str) -> str:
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

{release_section(root, version)}
""".rstrip() + "\n"


def command_cut(args: argparse.Namespace) -> int:
    if not re.fullmatch(r"T(?!0000)[0-9]{4}", args.task):
        raise ReleaseError("release --task requires a canonical ID, T0001-T9999")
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


def arch_label() -> str:
    return "aarch64" if os.uname().machine == "arm64" else os.uname().machine


def package_asset_name(version: str) -> str:
    return f"Install.Pivan_{version}_{arch_label()}.pkg"


def default_package_path(root: pathlib.Path, version: str) -> pathlib.Path:
    return root / "src-tauri/target/release/bundle/pkg" / package_asset_name(version)


def sha256_file(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_sidecar_text(asset: str, sha256: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._-]+\.pkg", asset):
        raise ReleaseError("invalid PKG asset name for checksum sidecar")
    if not re.fullmatch(r"[0-9a-f]{64}", sha256):
        raise ReleaseError("checksum must be a lowercase SHA-256 digest")
    return f"{sha256}  {asset}\n"


def verify_published_assets(root: pathlib.Path, repo: str, tag: str, asset: str, sha256: str) -> dict[str, Any]:
    expected = sha256_sidecar_text(asset, sha256).encode("ascii")
    sidecar = asset + ".sha256"
    latest = json.loads(run(["gh", "api", f"repos/{repo}/releases/latest"], cwd=root, capture=True))
    if latest["tag_name"] != tag:
        raise ReleaseError(f"latest release is {latest['tag_name']}, expected {tag}")
    for name in (asset, sidecar):
        matches = [entry for entry in latest["assets"] if entry["name"] == name and entry["state"] == "uploaded"]
        if len(matches) != 1:
            raise ReleaseError(f"expected one uploaded asset named {name} on {tag}")
        if name == asset and matches[0].get("digest") != f"sha256:{sha256}":
            raise ReleaseError(f"published PKG digest for {asset} differs from the verified checksum or is unavailable")
    with tempfile.TemporaryDirectory(prefix="pivan-release-checksum-") as temp:
        downloaded = pathlib.Path(temp) / sidecar
        run(["gh", "release", "download", tag, "--repo", repo, "--pattern", sidecar,
             "--output", str(downloaded)], cwd=root)
        if downloaded.read_bytes() != expected:
            raise ReleaseError(f"published checksum file {sidecar} does not match the verified PKG")
    return latest


def command_verify_published_assets(args: argparse.Namespace) -> int:
    latest = verify_published_assets(repo_root(), args.repo, args.tag, args.asset, args.sha256)
    print(f"Verified {args.asset} and {args.asset}.sha256 on {latest['html_url']}")
    return 0


def run_unchecked(args: list[str], *, cwd: pathlib.Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, cwd=str(cwd), text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)  # noqa: S603 - intentional CLI helper


def publish_signing_identities(args: argparse.Namespace) -> tuple[str | None, str | None]:
    if args.no_sign:
        return None, None
    app_identity = args.sign
    installer_identity = args.sign_installer or app_identity
    return app_identity, installer_identity


def package_release(root: pathlib.Path, args: argparse.Namespace) -> pathlib.Path:
    app_identity, installer_identity = publish_signing_identities(args)
    command = ["scripts/package-unified-installer-pkg.sh"]
    if app_identity:
        command.extend(["--sign-app", app_identity])
    if installer_identity:
        command.extend(["--sign-installer", installer_identity])
    if args.no_sign:
        command.append("--no-sign")
    run(command, cwd=root)
    return default_package_path(root, args.version)


def signing_identities(root: pathlib.Path) -> list[dict[str, str]]:
    if not shutil.which("security"):
        return []
    result = run_unchecked(["security", "find-identity", "-v", "-p", "codesigning"], cwd=root)
    identities: list[dict[str, str]] = []
    for line in result.stdout.splitlines():
        match = re.search(r'\) ([A-F0-9]{40}) "([^"]+)"', line)
        if not match:
            continue
        name = match.group(2)
        if name.startswith("Developer ID Application:"):
            kind = "developer-id-application"
        elif name.startswith("Developer ID Installer:"):
            kind = "developer-id-installer"
        elif name.startswith("Apple Development:"):
            kind = "apple-development"
        else:
            kind = "other"
        identities.append({"hash": match.group(1), "name": name, "kind": kind})
    return identities


def release_exists(root: pathlib.Path, repo: str, tag: str) -> dict[str, Any]:
    if not shutil.which("gh"):
        return {"checked": False, "reason": "gh not found", "exists": False}
    result = run_unchecked(["gh", "release", "view", tag, "--repo", repo, "--json", "url,isDraft,isPrerelease,assets,publishedAt"], cwd=root)
    if result.returncode != 0:
        return {"checked": True, "exists": False, "error": result.stderr.strip()}
    data = json.loads(result.stdout)
    data.update({"checked": True, "exists": True})
    return data


def remote_tag(root: pathlib.Path, tag: str) -> dict[str, Any]:
    result = run_unchecked(["git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}"], cwd=root)
    if result.returncode != 0:
        return {"checked": False, "exists": False, "error": result.stderr.strip()}
    line = result.stdout.strip()
    return {"checked": True, "exists": bool(line), "sha": line.split()[0] if line else None}


def local_tag_exists(root: pathlib.Path, tag: str) -> bool:
    return run_unchecked(["git", "rev-parse", "-q", "--verify", f"refs/tags/{tag}"], cwd=root).returncode == 0


def release_notes_has_version(root: pathlib.Path, version: str) -> bool:
    if release_file_path(root, version).exists():
        return True
    return f"## {version} —" in (root / "RELEASE_NOTES.md").read_text()


def status_summary(root: pathlib.Path, version: str, repo: str, base: str, tag: str) -> dict[str, Any]:
    fragments = read_fragments(root)
    package_path = default_package_path(root, version)
    return {
        "repo_root": str(root),
        "version": version,
        "current_version": current_version(root),
        "version_matches": current_version(root) == version,
        "branch": current_branch(root),
        "base": base,
        "on_base": current_branch(root) == base,
        "git_clean": git_clean(root),
        "fragments": {
            "total": len(fragments),
            "required": sum(1 for fragment in fragments if fragment.required),
            "optional": sum(1 for fragment in fragments if not fragment.required),
        },
        "release_notes_has_version": release_notes_has_version(root, version),
        "tag": {
            "name": tag,
            "local_exists": local_tag_exists(root, tag),
            "remote": remote_tag(root, tag),
        },
        "github_release": release_exists(root, repo, tag),
        "package": {
            "asset_name": package_asset_name(version),
            "path": str(package_path),
            "exists": package_path.exists(),
            "sha256": sha256_file(package_path) if package_path.exists() else None,
        },
        "signing_identities": signing_identities(root),
    }


def print_status(summary: dict[str, Any]) -> None:
    print(f"Release status for {summary['version']}")
    print(f"- repo: {summary['repo_root']}")
    print(f"- branch: {summary['branch']} (base {summary['base']}; on_base={summary['on_base']})")
    print(f"- git clean: {summary['git_clean']}")
    print(f"- current version: {summary['current_version']} (matches requested={summary['version_matches']})")
    fragments = summary["fragments"]
    print(f"- release-note fragments: {fragments['total']} total · {fragments['required']} required · {fragments['optional']} optional")
    print(f"- release notes contain version section: {summary['release_notes_has_version']}")
    tag = summary["tag"]
    print(f"- tag {tag['name']}: local={tag['local_exists']} remote={tag['remote'].get('exists')}")
    release = summary["github_release"]
    print(f"- GitHub release: checked={release.get('checked')} exists={release.get('exists')} url={release.get('url', '<none>')}")
    package = summary["package"]
    print(f"- package: exists={package['exists']} path={package['path']}")
    if package["sha256"]:
        print(f"  sha256={package['sha256']}")
    identities = summary["signing_identities"]
    counts: dict[str, int] = {}
    for identity in identities:
        counts[identity["kind"]] = counts.get(identity["kind"], 0) + 1
    print(f"- signing identities: {counts if counts else '<none or unavailable>'}")


def command_status(args: argparse.Namespace) -> int:
    root = repo_root()
    version = args.version or current_version(root)
    tag = args.tag or f"v{version}"
    summary = status_summary(root, version, args.repo, args.base, tag)
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        print_status(summary)
    if args.summary_json:
        pathlib.Path(args.summary_json).write_text(json.dumps(summary, indent=2) + "\n")
        print(f"Wrote summary JSON: {args.summary_json}")
    return 0


def codesign_summary(app_path: pathlib.Path) -> dict[str, Any]:
    verify = run_unchecked(["codesign", "--verify", "--deep", "--strict", str(app_path)], cwd=app_path.parent if app_path.parent.exists() else repo_root()) if shutil.which("codesign") else None
    details = run_unchecked(["codesign", "-dv", str(app_path)], cwd=app_path.parent if app_path.parent.exists() else repo_root()) if shutil.which("codesign") else None
    parsed: dict[str, str] = {}
    if details:
        for line in details.stderr.splitlines():
            if "=" in line:
                key, value = line.strip().split("=", 1)
                if key in {"Identifier", "TeamIdentifier", "Signed Time"}:
                    parsed[key] = value
    return {
        "available": shutil.which("codesign") is not None,
        "verify_exit": verify.returncode if verify else None,
        "verify_stderr": verify.stderr.strip() if verify and verify.returncode != 0 else "",
        "details": parsed,
    }


def app_metadata(app_path: pathlib.Path, expected_version: str | None = None) -> dict[str, Any]:
    info_path = app_path / "Contents/Info.plist"
    metadata: dict[str, Any] = {"app_path": str(app_path), "exists": app_path.exists(), "expected_version": expected_version}
    if info_path.exists():
        with info_path.open("rb") as handle:
            plist = plistlib.load(handle)
        metadata.update(
            {
                "version": plist.get("CFBundleShortVersionString"),
                "bundle_version": plist.get("CFBundleVersion"),
                "bundle_identifier": plist.get("CFBundleIdentifier"),
            }
        )
    metadata["version_matches"] = expected_version is None or metadata.get("version") == expected_version
    metadata["codesign"] = codesign_summary(app_path) if app_path.exists() else {"available": shutil.which("codesign") is not None}
    return metadata


def command_local_install(args: argparse.Namespace) -> int:
    root = repo_root()
    pkg = pathlib.Path(args.pkg).expanduser().resolve()
    app_path = pathlib.Path(args.app_path).expanduser()
    if not app_path.is_absolute():
        raise ReleaseError(f"--app-path must be absolute: {app_path}")
    if args.execute:
        if not pkg.exists():
            raise ReleaseError(f"installer package not found: {pkg}")
        installer_command = f"/usr/sbin/installer -pkg {shlex.quote(str(pkg))} -target /"
        if os.geteuid() == 0:
            run(["/usr/sbin/installer", "-pkg", str(pkg), "-target", "/"], cwd=root)
        else:
            run(["osascript", "-e", f"do shell script {json.dumps(installer_command)} with administrator privileges"], cwd=root)
    else:
        print(f"Dry run only. Re-run with --execute to install {pkg} to target /.")
    summary = {
        "pkg": str(pkg),
        "pkg_exists": pkg.exists(),
        "pkg_sha256": sha256_file(pkg) if pkg.exists() else None,
        "executed": bool(args.execute),
        "app": app_metadata(app_path, args.version),
    }
    if args.summary_json:
        pathlib.Path(args.summary_json).write_text(json.dumps(summary, indent=2) + "\n")
        print(f"Wrote summary JSON: {args.summary_json}")
    print(json.dumps(summary, indent=2))
    if args.version and summary["app"].get("version") != args.version:
        raise ReleaseError(f"installed app version is {summary['app'].get('version')}, expected {args.version}")
    codesign_exit = summary["app"].get("codesign", {}).get("verify_exit")
    if summary["app"].get("exists") and codesign_exit not in (0, None):
        raise ReleaseError(f"codesign verification failed for {app_path}")
    return 0


def command_publish(args: argparse.Namespace) -> int:
    root = repo_root()
    tag = args.tag or f"v{args.version}"
    if current_version(root) != args.version:
        raise ReleaseError(f"package.json version is {current_version(root)}, expected {args.version}")

    asset_name = package_asset_name(args.version)
    app_sign_identity, installer_sign_identity = publish_signing_identities(args)
    signing_status = args.signing_status or (
        "- App signed with the configured application signing identity when provided.\n"
        "- Installer signed with the configured installer signing identity when provided.\n"
        "- Not notarized unless the packaging/signing setup performed notarization separately. Public no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling."
    )

    if not args.execute:
        print("Dry run only. Re-run with --execute from clean main to package, tag, and publish.")
        print(f"Would require branch {args.base}; current branch is {current_branch(root)}")
        print(f"Would package unified installer {asset_name}")
        print(f"Would sign app with: {app_sign_identity or '<none>'}")
        print(f"Would sign installer with: {installer_sign_identity or '<none>'}")
        print(f"Would create/push tag {tag}")
        print(f"Would create GitHub release in {args.repo} with {asset_name} and {asset_name}.sha256")
        if args.summary_json:
            summary = status_summary(root, args.version, args.repo, args.base, tag)
            summary.update(
                {
                    "executed": False,
                    "app_sign_identity": app_sign_identity,
                    "installer_sign_identity": installer_sign_identity,
                }
            )
            pathlib.Path(args.summary_json).write_text(json.dumps(summary, indent=2) + "\n")
            print(f"Wrote dry-run summary JSON: {args.summary_json}")
        return 0

    if current_branch(root) != args.base:
        raise ReleaseError(f"publish must run from {args.base}; current branch is {current_branch(root)}")
    if not git_clean(root):
        raise ReleaseError("working tree must be clean before publish")

    asset_path = package_release(root, args)
    if not asset_path.exists():
        raise ReleaseError(f"expected unified installer PKG not found: {asset_path}")
    sha256 = sha256_file(asset_path)
    body_path = root / "tmp" / f"release-{args.version}.md"
    body_path.parent.mkdir(parents=True, exist_ok=True)
    body_path.write_text(release_body(root, args.version, asset_name, sha256, signing_status))
    sidecar_path = body_path.parent / f"{asset_name}.sha256"
    sidecar_path.write_bytes(sha256_sidecar_text(asset_name, sha256).encode("ascii"))

    head = run(["git", "rev-parse", "HEAD"], cwd=root, capture=True).strip()
    run(["git", "tag", "-a", tag, "-m", f"Pivan {args.version}", head], cwd=root)
    run(["git", "push", "origin", f"refs/tags/{tag}"], cwd=root)
    run(
        [
            "gh",
            "release",
            "create",
            tag,
            str(asset_path),
            str(sidecar_path),
            "--repo",
            args.repo,
            "--target",
            head,
            "--verify-tag",
            "--latest",
            "--title",
            f"Pivan {args.version}",
            "--notes-file",
            str(body_path),
        ],
        cwd=root,
    )
    release = verify_published_assets(root, args.repo, tag, asset_name, sha256)
    summary = {
        "version": args.version,
        "tag": tag,
        "repo": args.repo,
        "head": head,
        "asset_name": asset_name,
        "asset_path": str(asset_path),
        "sha256": sha256,
        "body_path": str(body_path),
        "checksum_asset_name": sidecar_path.name,
        "checksum_asset_path": str(sidecar_path),
        "release_url": release["html_url"],
        "latest_tag": release["tag_name"],
        "app_sign_identity": app_sign_identity,
        "installer_sign_identity": installer_sign_identity,
        "signing_status": signing_status,
    }
    if args.summary_json:
        pathlib.Path(args.summary_json).write_text(json.dumps(summary, indent=2) + "\n")
        print(f"Wrote publish summary JSON: {args.summary_json}")
    print(f"✅ published {tag}; asset={asset_name}; sha256={sha256}")
    print(json.dumps(summary, indent=2))
    return 0


def command_self_test(_: argparse.Namespace) -> int:
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp)
        release_dir = root / RELEASES_DIR
        release_dir.mkdir(parents=True)
        (release_dir / "0.1.0.md").write_text("## 0.1.0 — 2026-01-01\n\n### Changed\n\n- Old.\n")
        (root / "RELEASE_NOTES.md").write_text(release_notes_index(root, "0.1.0"))
        frag_dir = root / "release-notes/unreleased"
        frag_dir.mkdir(parents=True, exist_ok=True)
        (frag_dir / "T999-example.md").write_text(
            "---\ntask: T999\ncategory: Fixed\nrelease_note_required: true\n---\n- T999 — Fixed an example.\n"
        )
        consumed = promote_release_notes(root, "0.1.1", "T0998", "2026-01-02")
        assert consumed == 1
        text = (root / "RELEASE_NOTES.md").read_text()
        assert "**Current app version:** 0.1.1" in text
        assert "## 0.1.1 — 2026-01-02" not in text
        assert "[0.1.1 — 2026-01-02](release-notes/releases/0.1.1.md)" in text
        archive = release_file_path(root, "0.1.1").read_text()
        assert "## 0.1.1 — 2026-01-02" in archive
        assert "T999 — Fixed an example" in archive
        assert "T0998" not in archive
        assert "Cut Pivan" not in archive
        assert not list(frag_dir.glob("*.md"))
        body = release_body(root, "0.1.1", "Install.Pivan_0.1.1_aarch64.pkg", "abc123", "- App signed.\n- Installer signed.\n- Not notarized.")
        assert "T0998" not in body
        assert "Cut Pivan" not in body
        assert "sha256: abc123" in body
        assert "Install.Pivan_0.1.1_aarch64.pkg" in body
        assert "Install Pivan.pkg" in body
        data = b"pivan"
        sample = root / "sample.bin"
        sample.write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        assert sha256_file(sample) == digest
        assert sha256_sidecar_text("Install.Pivan_0.1.1_aarch64.pkg", digest) == (
            f"{digest}  Install.Pivan_0.1.1_aarch64.pkg\n"
        )
        assert package_asset_name("0.1.1").startswith("Install.Pivan_0.1.1_")
        app_identity, installer_identity = publish_signing_identities(
            argparse.Namespace(sign="App Identity", sign_installer=None, no_sign=False)
        )
        assert app_identity == "App Identity"
        assert installer_identity == "App Identity"
        app_identity, installer_identity = publish_signing_identities(
            argparse.Namespace(sign="App Identity", sign_installer="Installer Identity", no_sign=False)
        )
        assert app_identity == "App Identity"
        assert installer_identity == "Installer Identity"
        assert publish_signing_identities(
            argparse.Namespace(sign="App Identity", sign_installer="Installer Identity", no_sign=True)
        ) == (None, None)
        legacy = root / "legacy"
        legacy.mkdir()
        (legacy / "RELEASE_NOTES.md").write_text("# Release Notes\n\n## 0.1.2 — 2026-01-03\n\n### Fixed\n\n- Legacy.\n")
        assert "Legacy." in release_section(legacy, "0.1.2")
    print("✅ release_full.py self-test passed")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Automate Pivan full-release mechanics")
    sub = parser.add_subparsers(dest="command", required=True)

    cut = sub.add_parser("cut", help="Apply version metadata and release-note promotion")
    cut.add_argument("--version", required=True)
    cut.add_argument("--task", required=True, help="Release task ID, e.g. T0366")
    cut.add_argument("--date", default=date.today().isoformat())
    cut.add_argument("--execute", action="store_true", help="Actually modify files")
    cut.set_defaults(func=command_cut)

    body = sub.add_parser("release-body", help="Generate a GitHub release body from the selected per-version release-note file")
    body.add_argument("--version", required=True)
    body.add_argument("--asset", required=True)
    body.add_argument("--sha256", required=True)
    body.add_argument("--signing-status", required=True)
    body.add_argument("--output")
    body.set_defaults(func=command_body)

    publish = sub.add_parser("publish", help="Package unified installer PKG, tag, and create GitHub release")
    publish.add_argument("--version", required=True)
    publish.add_argument("--repo", default="eye1/pivan")
    publish.add_argument("--base", default="main")
    publish.add_argument("--tag")
    sign_group = publish.add_mutually_exclusive_group()
    sign_group.add_argument(
        "--sign",
        help="Application signing identity passed to package-unified-installer-pkg.sh --sign-app; also defaults installer signing when --sign-installer is omitted",
    )
    sign_group.add_argument("--no-sign", action="store_true")
    publish.add_argument("--sign-installer", help="Installer signing identity passed to package-unified-installer-pkg.sh --sign-installer")
    publish.add_argument("--signing-status")
    publish.add_argument("--summary-json", help="Write machine-readable publish evidence to this path")
    publish.add_argument("--execute", action="store_true", help="Actually package, tag, and publish")
    publish.set_defaults(func=command_publish)

    verify = sub.add_parser("verify-published-assets", help="Verify the latest release PKG digest and downloaded checksum file")
    verify.add_argument("--repo", default="eye1/pivan")
    verify.add_argument("--tag", required=True)
    verify.add_argument("--asset", required=True)
    verify.add_argument("--sha256", required=True)
    verify.set_defaults(func=command_verify_published_assets)

    status = sub.add_parser("status", help="Summarize release readiness without mutating state")
    status.add_argument("--version", help="Release version to inspect; defaults to package.json version")
    status.add_argument("--repo", default="eye1/pivan")
    status.add_argument("--base", default="main")
    status.add_argument("--tag")
    status.add_argument("--json", action="store_true", help="Print machine-readable JSON instead of text")
    status.add_argument("--summary-json", help="Write the status summary JSON to this path")
    status.set_defaults(func=command_status)

    local_install = sub.add_parser("local-install", help="Install a release PKG locally and verify /Applications/Pivan.app")
    local_install.add_argument("--pkg", required=True, help="Installer PKG path to install")
    local_install.add_argument("--version", required=True, help="Expected installed app version")
    local_install.add_argument("--app-path", default="/Applications/Pivan.app")
    local_install.add_argument("--summary-json", help="Write machine-readable install evidence to this path")
    local_install.add_argument("--execute", action="store_true", help="Actually run macOS installer; otherwise verify/dry-run only")
    local_install.set_defaults(func=command_local_install)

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
