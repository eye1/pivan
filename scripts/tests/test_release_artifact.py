import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import subprocess

import pytest

from scripts import verify_release_artifact as artifact


@pytest.fixture
def package(tmp_path, monkeypatch):
    root = tmp_path / "release with spaces"
    root.mkdir()
    tree = root / "fixture"
    tree.mkdir()
    payload = tree / "Payload"
    app = payload / "Applications/Pivan.app"
    scripts = root / "generated scripts"
    scripts.mkdir()

    def put(path, value=b"fixture", mode=0o644):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value)
        path.chmod(mode)

    put(tree / "PackageInfo", b'<?xml version="1.0"?><pkg-info identifier="com.pivan.installer" version="1.2.3" install-location="/"/>')
    put(app / "Contents/Info.plist", plistlib.dumps({
        "CFBundleVersion": "1.2.3", "CFBundleShortVersionString": "1.2.3", "CFBundleExecutable": "Pivan"}))
    put(app / "Contents/MacOS/Pivan", mode=0o755)
    harness = payload / "Library/Pivan/harness"
    for name in ("cli.py", "app_interface.py", "runtime_context.py", "git_index_lock.py",
                 "runtime/repository_paths.py", "runtime/worktree_paths.py"):
        put(harness / name, mode=0o755 if name == "cli.py" else 0o644)
    put(harness / "VERSION", b"1.2.3\n")
    put(payload / "usr/local/bin/pivan-harness",
        b"PIVAN-HARNESS-LAUNCHER /Library/Pivan/python/bin/python3 /Library/Pivan/harness/cli.py", 0o755)
    for name in ("preinstall", "postinstall", "pivan_prereq_setup.sh", "pivan_managed_layout.sh",
                 "pivan_git_tools_setup.sh", "managed_tools.py", "pivan-python-requirements.txt",
                 "check-launcher-collision.sh"):
        put(scripts / name, b"never execute this", 0o755)
        put(tree / "Scripts" / name, b"never execute this", 0o755)
        if name not in ("preinstall", "postinstall", "check-launcher-collision.sh"):
            put(payload / "Library/Pivan/prerequisites" / name, mode=0o755)
    put(app / "Contents/Resources/bundled-node/bin/node", mode=0o755)
    put(app / "Contents/Resources/bundled-node/LICENSE")
    pi = app / "Contents/Resources/bundled-pi-cli"
    dependencies = {"@earendil-works/pi-coding-agent": "1.5.0", "web-tree-sitter": "0.27.1", "tree-sitter-bash": "0.25.1"}
    put(pi / "package.json", json.dumps({"dependencies": dependencies}).encode())
    for name, version in dependencies.items():
        put(pi / f"node_modules/{name}/package.json", json.dumps({"version": version, "bin": {"pi": "dist/bundle/cli.js"}}).encode())
    for name in ("@earendil-works/pi-coding-agent/dist/bundle/cli.js", "web-tree-sitter/web-tree-sitter.js",
                 "web-tree-sitter/web-tree-sitter.wasm", "tree-sitter-bash/tree-sitter-bash.wasm"):
        put(pi / f"node_modules/{name}", mode=0o755)
    put(pi / "pivan-claude-code.ts")
    put(pi / "pivan-web-search.ts")
    extension = "@earendil-works/pi-claude-code"
    source = "https://codeload.github.com/earendil-works/pi-claude-code/tar.gz/53f46bb5f05ac97c01f077b5bc7b6bb765ce415f"
    dependencies[extension] = source
    put(pi / "package.json", json.dumps({"dependencies": dependencies}).encode())
    hashes = {}
    for name in ("package.json", "LICENSE", "src/index.ts", "src/inert-mcp.mjs", "src/stream.ts", "src/transcript.ts"):
        put(pi / f"node_modules/{extension}/{name}")
        hashes[name] = hashlib.sha256(b"fixture").hexdigest()
    put(pi / "claude-code-resource.json", json.dumps({
        "package": extension, "version": "0.1.0", "license": "MIT",
        "entry": "src/index.ts", "source": source, "sha256": hashes,
    }).encode())
    pkg = root / "Install.Pivan.pkg"
    pkg.write_bytes(b"package bytes")
    certificate = b"fixture DER certificate"
    calls = []

    def native(args, **kwargs):
        assert kwargs["capture_output"] and not kwargs["check"]
        calls.append(args)
        stdout, stderr, code = "", "", 0
        if args[:2] == ("pkgutil", "--expand-full"):
            shutil.copytree(tree, args[3], symlinks=True)
        elif args[:2] == ("codesign", "-dvv"):
            stderr = "Authority=Codexa Pivan\nSignature size=123\n"
        elif args[:2] == ("codesign", "--display"):
            Path(args[2].split("=", 1)[1] + "0").write_bytes(certificate)
        elif list(args[:2]) == ["pkgutil", "--check-signature"]:
            stdout, code = "Package:\n   Status: no signature\n", 1
        return subprocess.CompletedProcess(args, code, stdout, stderr)

    monkeypatch.setattr(subprocess, "run", native)
    return root, tree, scripts, pkg, hashlib.sha256(certificate).hexdigest(), calls, native


def verify(package, **overrides):
    root, _, scripts, pkg, pin, _, _ = package
    args = dict(pkg=pkg, version="1.2.3", authority="Codexa Pivan", fingerprint=pin,
                scripts_root=scripts, output=root / "fresh output")
    args.update(overrides)
    return artifact.verify(**args)


def test_positive_artifact_and_structural_xml_version(package):
    sha, pin = verify(package)
    assert sha == artifact.digest(package[3])
    assert pin == package[4].upper()
    calls = package[5]
    assert len(calls) == 5
    assert any(args[:4] == ("codesign", "--verify", "--deep", "--strict") for args in calls)
    assert all(args[0] in ("pkgutil", "codesign") for args in calls)


@pytest.mark.parametrize("relative", [
    "Payload/Applications/Pivan.app/Contents/MacOS/Pivan",
    "Payload/Library/Pivan/harness/cli.py",
    "Payload/Library/Pivan/harness/runtime/repository_paths.py",
    "Payload/Library/Pivan/prerequisites/pivan_prereq_setup.sh",
    "Payload/usr/local/bin/pivan-harness",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-node/bin/node",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-node/LICENSE",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/tree-sitter-bash/tree-sitter-bash.wasm",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/pivan-claude-code.ts",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-claude-code/LICENSE",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-claude-code/src/stream.ts",
    "Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-claude-code/src/transcript.ts",
    "Scripts/postinstall",
])
def test_missing_required_resource(package, relative):
    (package[1] / relative).unlink()
    with pytest.raises((artifact.VerificationError, OSError)):
        verify(package)


@pytest.mark.parametrize("relative,value", [
    ("Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-claude-code/src/index.ts", b"changed"),
    ("Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-claude-code/src/transcript.ts", b"changed"),
    ("PackageInfo", b'<?xml version="1.0"?><pkg-info version="9.8.7"/>'),
    ("Payload/Library/Pivan/harness/VERSION", b"9.8.7"),
    ("Scripts/postinstall", b"changed"),
    ("Payload/usr/local/bin/pivan-harness", b"wrong launcher"),
    ("Payload/Applications/Pivan.app/Contents/Resources/bundled-pi-cli/node_modules/web-tree-sitter/package.json", b'{"version":"wrong"}'),
])
def test_changed_required_invariant(package, relative, value):
    (package[1] / relative).write_bytes(value)
    with pytest.raises(artifact.VerificationError):
        verify(package)


@pytest.mark.parametrize("key", ["CFBundleVersion", "CFBundleShortVersionString"])
def test_plist_version_mismatch(package, key):
    path = package[1] / "Payload/Applications/Pivan.app/Contents/Info.plist"
    value = plistlib.loads(path.read_bytes())
    value[key] = "9.8.7"
    path.write_bytes(plistlib.dumps(value))
    with pytest.raises(artifact.VerificationError, match=key):
        verify(package)


@pytest.mark.parametrize("mode", ["authority", "certificate", "signed-pkg", "pkgutil-error", "expand-error", "codesign-error", "changed-input"])
def test_native_failure_or_identity_mismatch(package, monkeypatch, mode):
    original = package[6]

    def native(args, **kwargs):
        if mode == "expand-error" and args[:2] == ("pkgutil", "--expand-full"):
            return subprocess.CompletedProcess(args, 42, "", "expansion failed")
        if mode == "codesign-error" and args[:2] == ("codesign", "--verify"):
            return subprocess.CompletedProcess(args, 1, "", "invalid signature")
        result = original(args, **kwargs)
        if mode == "authority" and args[:2] == ("codesign", "-dvv"):
            result.stderr = "Authority=Other Signer\n"
        if list(args[:2]) == ["pkgutil", "--check-signature"]:
            if mode == "signed-pkg":
                result.returncode, result.stdout = 0, "Status: signed\n"
            if mode == "pkgutil-error":
                result.returncode = 42
            if mode == "changed-input":
                package[3].write_bytes(b"replaced")
        return result

    monkeypatch.setattr(subprocess, "run", native)
    with pytest.raises(artifact.VerificationError):
        verify(package, **({"fingerprint": "00" * 32} if mode == "certificate" else {}))


@pytest.mark.parametrize("kind", ["directory", "file", "dangling-link"])
def test_refuse_output_reuse_before_native_effects(package, kind):
    output = package[0] / "fresh output"
    if kind == "directory":
        output.mkdir()
    elif kind == "file":
        output.write_text("preserve")
    else:
        output.symlink_to(package[0] / "absent")
    with pytest.raises(artifact.VerificationError, match="already exists"):
        verify(package)
    assert not package[5]


def test_reject_out_of_tree_resource_and_nonexecutable_entry(package):
    binary = package[1] / "Payload/Applications/Pivan.app/Contents/MacOS/Pivan"
    binary.chmod(0o644)
    with pytest.raises(artifact.VerificationError, match="not executable"):
        verify(package)
    binary.unlink()
    binary.symlink_to(package[3])
    with pytest.raises(artifact.VerificationError, match="escapes payload"):
        verify(package, output=package[0] / "second output")


def test_malformed_metadata_and_cli_failure_are_not_success(package, monkeypatch, capsys):
    (package[1] / "PackageInfo").write_text("not xml")
    root, _, scripts, pkg, pin, _, _ = package
    monkeypatch.setattr("sys.argv", ["verify", "--pkg", str(pkg), "--version", "1.2.3",
                        "--authority", "Codexa Pivan", "--certificate-sha256", pin,
                        "--scripts-root", str(scripts), "--output-dir", str(root / "output")])
    assert artifact.main() == 1
    captured = capsys.readouterr()
    assert "Artifact NOT verified" in captured.err
    assert "Artifact verified:" not in captured.out


@pytest.mark.parametrize("version", ["0.5.17", "0.5.17-rc.1", "0.5.17-rc.12"])
def test_accepts_release_and_release_candidate_versions(package, version):
    tree = package[1]
    (tree / "PackageInfo").write_text(
        f'<?xml version="1.0"?><pkg-info identifier="com.pivan.installer" version="{version}" install-location="/"/>')
    plist = tree / "Payload/Applications/Pivan.app/Contents/Info.plist"
    value = plistlib.loads(plist.read_bytes())
    value.update(CFBundleVersion=version, CFBundleShortVersionString=version)
    plist.write_bytes(plistlib.dumps(value))
    (tree / "Payload/Library/Pivan/harness/VERSION").write_text(f"{version}\n")
    sha, _ = verify(package, version=version)
    assert sha == artifact.digest(package[3])


@pytest.mark.parametrize("version", ["0.5.17-rc", "0.5.17-rc.0", "0.5.17-rc.01", "0.5.17-beta.1",
                                     "0.5.17-rc.1+x", "0.5.17-RC.1", "0.5", "v0.5.17"])
def test_rejects_other_version_shapes_before_native_effects(package, version):
    with pytest.raises(artifact.VerificationError, match="x.y.z-rc.N"):
        verify(package, version=version)
    assert not package[5]
