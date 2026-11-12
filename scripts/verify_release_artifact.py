#!/usr/bin/env python3
"""Verify a signed-app/unsigned-installer artifact without executing its payload."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import xml.etree.ElementTree as ET


class VerificationError(RuntimeError):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise VerificationError(message)


def run(*args: str) -> subprocess.CompletedProcess:
    result = subprocess.run(args, capture_output=True, text=True, check=False)
    require(result.returncode == 0,
            f"{args[0]} failed ({result.returncode}): {(result.stdout + result.stderr)[-1500:]}")
    return result


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def resource(root: Path, relative: str, *, executable: bool = False) -> Path:
    path = root / relative
    resolved = path.resolve(strict=True)
    require(resolved.is_relative_to(root.resolve()), f"resource escapes payload: {path}")
    require(resolved.is_file() and resolved.stat().st_size > 0, f"missing/empty resource: {path}")
    if executable:
        require(bool(resolved.stat().st_mode & 0o111), f"resource is not executable: {path}")
    return resolved


def verify_payload(expanded: Path, version: str, scripts_root: Path) -> Path:
    info = ET.parse(resource(expanded, "PackageInfo")).getroot()
    require(info.tag == "pkg-info" and info.get("version") == version,
            f"PackageInfo pkg-info version mismatch: expected {version}, got {info.get('version')}")
    require(info.get("identifier") == "com.pivan.installer" and info.get("install-location") == "/",
            "unexpected PackageInfo identifier/install-location")
    payload = expanded / "Payload"
    require(payload.is_dir() and not payload.is_symlink(), "missing/unsafe Payload directory")
    app = payload / "Applications/Pivan.app"
    with resource(payload, "Applications/Pivan.app/Contents/Info.plist").open("rb") as stream:
        plist = plistlib.load(stream)
    for key in ("CFBundleShortVersionString", "CFBundleVersion"):
        require(plist.get(key) == version, f"app {key} mismatch: expected {version}, got {plist.get(key)}")
    require(plist.get("CFBundleExecutable") == "Pivan", "unexpected app executable declaration")
    resource(app, "Contents/MacOS/Pivan", executable=True)
    require(resource(payload, "Library/Pivan/harness/VERSION").read_text().strip() == version,
            "payload harness VERSION mismatch")
    for name in ("cli.py", "app_interface.py", "runtime_context.py", "reference_docs.py", "git_index_lock.py",
                 "runtime/repository_paths.py", "runtime/worktree_paths.py",
                 "references/checklist-schema.md", "references/kanban-json-schema.md",
                 "references/kanban.schema.json", "references/workspace-hygiene.md"):
        resource(payload, f"Library/Pivan/harness/{name}", executable=name == "cli.py")
    launcher = resource(payload, "usr/local/bin/pivan-harness", executable=True).read_text()
    for marker in ("PIVAN-HARNESS-LAUNCHER", "/Library/Pivan/python/bin/python3",
                   "/Library/Pivan/harness/cli.py"):
        require(marker in launcher, f"launcher missing canonical target: {marker}")
    for name in ("pivan_prereq_setup.sh", "pivan_managed_layout.sh", "pivan_git_tools_setup.sh",
                 "managed_tools.py", "pivan-python-requirements.txt"):
        resource(payload, f"Library/Pivan/prerequisites/{name}", executable=name == "pivan_prereq_setup.sh")
    # Representative current-layout proof, not an exhaustive dependency inventory.
    # Resolve declared entrypoints; both in-tree links and Tauri materialized files work.
    pi = app / "Contents/Resources/bundled-pi-cli"
    require(pi.resolve().is_relative_to(app.resolve()), "bundled Pi root escapes app")
    declared = json.loads(resource(pi, "package.json").read_text())["dependencies"]
    require(isinstance(declared, dict), "bundled Pi dependencies must be an object")
    for name in ("@earendil-works/pi-coding-agent", "web-tree-sitter", "tree-sitter-bash"):
        metadata = json.loads(resource(pi, f"node_modules/{name}/package.json").read_text())
        require(isinstance(metadata, dict), f"invalid bundled dependency metadata: {name}")
        require(metadata.get("version") == declared.get(name) and bool(declared.get(name)),
                f"bundled dependency version mismatch: {name}")
        if name == "@earendil-works/pi-coding-agent":
            entry = metadata.get("bin", {})
            entry = entry if isinstance(entry, str) else entry.get("pi")
            require(isinstance(entry, str) and bool(entry), "bundled Pi has no declared pi entrypoint")
            resource(pi, f"node_modules/{name}/{entry}", executable=True)
    for path in ("node_modules/web-tree-sitter/web-tree-sitter.js",
                 "node_modules/web-tree-sitter/web-tree-sitter.wasm",
                 "node_modules/tree-sitter-bash/tree-sitter-bash.wasm"):
        resource(pi, path)

    verify_claude_code_resource(pi)

    expected = {path.name for path in scripts_root.iterdir()}
    archived = expanded / "Scripts"
    require(archived.is_dir() and not archived.is_symlink(), "missing/unsafe archived Scripts directory")
    require(expected == {path.name for path in archived.iterdir()}, "archived script inventory mismatch")
    require({"preinstall", "postinstall", "pivan_prereq_setup.sh", "pivan_managed_layout.sh",
             "pivan_git_tools_setup.sh", "managed_tools.py", "pivan-python-requirements.txt",
             "check-launcher-collision.sh"}.issubset(expected), "generated script set incomplete")
    for name in sorted(expected):
        generated = resource(scripts_root, name)
        actual = resource(archived, name)
        require(actual.read_bytes() == generated.read_bytes(), f"archived script mismatch: {name}")
        require(actual.stat().st_mode & 0o111 == generated.stat().st_mode & 0o111,
                f"archived script executable mode mismatch: {name}")
    return app


def verify_claude_code_resource(pi: Path) -> None:
    manifest = json.loads(resource(pi, "claude-code-resource.json").read_text())
    require(manifest["package"] == "@earendil-works/pi-claude-code" and
            manifest["version"] == "0.1.0" and manifest["license"] == "MIT" and
            manifest["entry"] == "src/index.ts", "unexpected Claude Code resource identity")
    declared = json.loads(resource(pi, "package.json").read_text())["dependencies"]
    require(declared[manifest["package"]] == manifest["source"], "Claude Code source pin mismatch")
    package = pi / "node_modules" / manifest["package"]
    hashes = manifest["sha256"]
    require(all(name in hashes for name in ("package.json", "LICENSE", "src/index.ts", "src/inert-mcp.mjs")),
            "incomplete Claude Code inventory")
    for name, expected_hash in hashes.items():
        require(digest(resource(package, name)) == expected_hash,
                f"Claude Code resource digest mismatch: {name}")


def verify_signature(app: Path, output: Path, authority: str, fingerprint: str) -> str:
    run("codesign", "--verify", "--deep", "--strict", str(app))
    details = run("codesign", "-dvv", str(app))
    text = details.stdout + details.stderr
    require(f"Authority={authority}" in text.splitlines() and "Signature=adhoc" not in text,
            f"extracted app authority mismatch: expected {authority}")
    prefix = output / "certificate-"
    run("codesign", "--display", f"--extract-certificates={prefix}", str(app))
    certificate = resource(output, "certificate-0")
    observed = digest(certificate).upper()
    require(observed == fingerprint, f"extracted app certificate mismatch: got SHA-256 {observed}")
    return observed


def verify(pkg: Path, version: str, authority: str, fingerprint: str,
           scripts_root: Path, output: Path) -> tuple[str, str]:
    require(bool(re.fullmatch(r"\d+\.\d+\.\d+", version)), "expected version must be x.y.z")
    fingerprint = fingerprint.replace(":", "").upper()
    require(bool(re.fullmatch(r"[0-9A-F]{64}", fingerprint)), "certificate SHA-256 must contain 64 hex digits")
    require(bool(authority.strip()) and "\n" not in authority, "expected authority is required")
    pkg = pkg.resolve(strict=True)
    scripts_root = scripts_root.resolve(strict=True)
    require(pkg.is_file() and pkg.suffix == ".pkg" and pkg.stat().st_size > 0, "input must be a nonempty PKG file")
    require(scripts_root.is_dir(), "generated scripts root must be a directory")
    # Only create one fresh child of an existing directory. Never adopt, clear or
    # overwrite an existing extraction, including dangling symlinks.
    require(not os.path.lexists(output), f"output already exists; choose a fresh directory: {output}")
    output = output.parent.resolve(strict=True) / output.name
    require(not pkg.is_relative_to(output) and not scripts_root.is_relative_to(output),
            "output must not contain input package/scripts")
    original_hash = digest(pkg)
    output.mkdir()
    expanded = output / "expanded"
    run("pkgutil", "--expand-full", str(pkg), str(expanded))
    app = verify_payload(expanded, version, scripts_root)
    observed = verify_signature(app, output, authority, fingerprint)
    signature = subprocess.run(["pkgutil", "--check-signature", str(pkg)],
                               capture_output=True, text=True, check=False)
    text = signature.stdout + signature.stderr
    (output / "installer-signature.txt").write_text(text)
    require(signature.returncode in (0, 1) and
            "Status: no signature" in [line.strip() for line in text.splitlines()],
            f"expected intentionally unsigned installer; pkgutil exit={signature.returncode}: {text[-1500:]}")
    require(digest(pkg) == original_hash, "input PKG changed during verification")
    return original_hash, observed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pkg", type=Path, required=True, help="Final unsigned PKG; never installed or modified")
    parser.add_argument("--version", required=True, help="Expected app, harness and pkg-info version")
    parser.add_argument("--authority", required=True, help="Expected extracted app codesign authority")
    parser.add_argument("--certificate-sha256", required=True, help="Pinned app certificate SHA-256 (colon hex accepted)")
    parser.add_argument("--scripts-root", type=Path, required=True, help="Current helper-generated installer scripts")
    parser.add_argument("--output-dir", type=Path, required=True, help="Fresh absent directory under existing scratch parent")
    args = parser.parse_args()
    try:
        sha256, certificate = verify(args.pkg, args.version, args.authority, args.certificate_sha256,
                                     args.scripts_root, args.output_dir.absolute())
    except (VerificationError, OSError, ValueError, KeyError, TypeError, ET.ParseError) as error:
        print(f"Artifact NOT verified: {error}", file=sys.stderr)
        return 1
    print(f"Artifact verified: {args.pkg.resolve()}\nversion: {args.version}\n"
          f"app authority: {args.authority}\ncertificate SHA-256: {certificate}\n"
          f"installer: unsigned / not notarized\nsha256: {sha256}\n"
          "Passed: extracted strict signature, certificate, versions, payload and archived scripts. "
          "No payload executed; source/build provenance and release authority remain separate.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
