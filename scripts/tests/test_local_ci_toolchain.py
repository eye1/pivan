"""Offline command probes for the real local CI shell dispatcher (also on Linux)."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


DRIVER = r'''
import json, os, pathlib, subprocess, sys
name, *args = sys.argv[1:]
root = pathlib.Path(os.environ["PROBE_ROOT"])
with (root / "commands.jsonl").open("a") as log:
    log.write(json.dumps({"name": name, "args": args, "python": sys.executable,
        "routing": {k: v for k, v in os.environ.items() if k.startswith("PIVAN_") and k != "PIVAN_BUILD_SENTINEL"},
        "sentinel": os.environ.get("PIVAN_BUILD_SENTINEL"), "env": {
        key: os.environ.get(key) for key in (
            "RUSTC", "RUSTDOC", "RUSTC_WRAPPER", "RUSTC_WORKSPACE_WRAPPER",
            "RUSTUP_TOOLCHAIN", "PIVAN_WORKSPACE_ROOT", "PIVAN_REPOSITORIES_ROOT",
            "PIVAN_WORKTREE_ROOT", "BASH_ENV", "PYTHONDONTWRITEBYTECODE",
        )}}) + "\n")
scenario = os.environ.get("SCENARIO", "")
if name == "python3":
    if args and args[0] == "scripts/local_full_ci_applicability.py":
        profile = os.environ.get("PROFILE", "rust")
        print(json.dumps(dict(tier=args[args.index("--tier") + 1], profile=profile,
            applicable=profile not in ("none", "exempt"), domains=[profile],
            release_notes_changed=False, classification_failed=False, reason="fixture",
            stages=[], files=["fixture"])))
    elif args[:2] == ["-m", "pytest"]:
        if args[2:] == ["--version"]:
            if scenario in ("missing-pytest", "broken-pytest"):
                sys.exit("pytest unavailable fixture")
            print("pytest fixture version")
        elif scenario == "failing-pytest":
            sys.exit("genuine pytest fixture failure")
    elif args and args[0] == "-":
        os.execv(sys.executable, [sys.executable, *args])
    # Repository guardrails, pytest and release-note checks are recording stubs.
elif name == "rustup":
    assert os.environ.get("RUSTUP_AUTO_INSTALL") == "0", "preflight must not install toolchains"
    assert args[:2] == ["which", "--toolchain"], args
    if scenario == "missing-toolchain" or scenario == "missing-" + args[-1]:
        sys.exit("toolchain/component is not installed (fixture diagnostic)")
    print(root / "selected toolchain" / args[-1])
elif name in ("rustc", "rustdoc"):
    if scenario == "broken-" + name:
        sys.exit("broken executable fixture")
    if "-Z" in args:
        assert "selected toolchain" in str(pathlib.Path(sys.argv[0])), sys.argv
    else:
        release = "1.90.0" if scenario == "stable-compiler" else "1.98.0-nightly"
        print(name + " " + release + " (fixture 2026-06-06)\nrelease: " + release)
elif name == "cargo":
    assert not any(arg.startswith("+") for arg in args), "not a rustup proxy"
    if args == ["--version"]:
        if scenario == "broken-cargo":
            sys.exit("selected cargo dispatch fixture failure")
        print("cargo 1.98.0-nightly")
    elif args == ["udeps", "--version"]:
        if scenario == "missing-udeps":
            sys.exit("error: no such command: `udeps`")
        if scenario == "broken-udeps":
            sys.exit("udeps dynamic loader fixture failure")
        print("cargo-udeps 0.1.61")
    elif args and args[0] in ("rustc", "udeps"):
        assert os.environ.get("RUSTUP_AUTO_INSTALL") == "0"
        assert os.environ["RUSTC"] == str(root / "selected toolchain" / "rustc")
        assert os.environ["RUSTDOC"] == str(root / "selected toolchain" / "rustdoc")
        compiler = [os.environ["RUSTC"], "-Z", "binary-dep-depinfo"]
        # Model Cargo's wrapper nesting, preserving both override variables.
        for key in ("RUSTC_WORKSPACE_WRAPPER", "RUSTC_WRAPPER"):
            if os.environ.get(key):
                compiler.insert(0, os.environ[key])
        subprocess.run(compiler, check=True)
        if args[0] == "udeps" and scenario == "unused-dependency":
            sys.exit("unused dependency fixture failure")
else:
    if name == "npm" and os.environ.get("STOP_AT_NPM"):
        sys.exit(73)
'''


class TestLocalCiToolchain(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="local CI toolchain ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.repo = self.root / "repo with spaces"
        (self.repo / "scripts").mkdir(parents=True)
        (self.repo / "src-tauri").mkdir()
        source = Path(__file__).resolve().parents[2]
        shutil.copy2(source / "scripts/local-full-ci.sh", self.repo / "scripts/local-full-ci.sh")
        self.bin = self.root / "bin with spaces"
        self.bin.mkdir()
        self.selected = self.root / "selected toolchain"
        self.selected.mkdir()
        self.env = {
            key: value for key, value in os.environ.items()
            if not key.startswith(("RUST", "CARGO", "PIVAN_"))
            and key not in ("BASH_ENV", "PYTHONPATH", "PYTHONPYCACHEPREFIX")
        }
        self.env.update(PATH=str(self.bin), PROBE_ROOT=str(self.root),
                        PROBE_PYTHON=sys.executable, TMPDIR=str(self.root),
                        PIVAN_WORKSPACE_ROOT="sentinel", PIVAN_WORKTREE_ROOT="sentinel",
                        PIVAN_REPOSITORIES_ROOT="sentinel")
        for command in ("dirname", "mktemp", "rm", "env", "tail", "cut", "grep", "head", "chmod", "sed"):
            (self.bin / command).symlink_to(shutil.which(command))
        for folder, names in ((self.bin, ("python3", "cargo", "rustup", "npm", "npx")),
                              (self.selected, ("cargo", "rustc", "rustdoc"))):
            for name in names:
                self.executable(folder / name, '#!/bin/bash\nexec "$PROBE_PYTHON" "$0.py" "${0##*/}" "$@"\n')
                (folder / (name + ".py")).write_text(DRIVER)

    def executable(self, path, content):
        path.write_text(content)
        path.chmod(0o755)
        return str(path)

    def run_ci(self, *, profile="rust", tier="final", scenario="", success=True, **env):
        self.env.update(PROFILE=profile, SCENARIO=scenario, **env)
        result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--" + tier],
                                cwd=self.repo, env=self.env, capture_output=True, text=True)
        if success:
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(list(self.root.glob("pivan-udeps-preflight.*")), [])
        self.assertEqual(list(self.root.glob("pivan-local-ci-python.*")), [])
        return result.stdout + result.stderr

    def commands(self):
        return [json.loads(line) for line in (self.root / "commands.jsonl").read_text().splitlines()]

    def assert_no_heavy_work(self):
        for command in self.commands():
            self.assertNotIn(command["name"], ("npm", "npx"), command)
            self.assertNotIn(command["args"][0] if command["args"] else "", ("clippy", "build", "test"))
            if command["args"][:2] == ["-m", "pytest"]:
                self.assertEqual(command["args"], ["-m", "pytest", "--version"])

    def test_homebrew_first_and_proxy_layouts_use_matching_children(self):
        for proxy in (False, True):
            with self.subTest(proxy=proxy):
                if proxy:
                    (self.bin / "cargo").unlink()
                    (self.bin / "cargo").symlink_to(self.selected / "cargo")
                output = self.run_ci(RUSTC="parent compiler", RUSTDOC="parent docs",
                                     UDEPS_TOOLCHAIN="nightly-custom", RUSTUP_TOOLCHAIN="parent-stable")
                self.assertIn("inherited compiler overrides remain unchanged", output)
                commands = self.commands()
                actual = [c for c in commands if c["args"][:3] == ["udeps", "--workspace", "--manifest-path"]]
                self.assertTrue(actual)
                for command in actual:
                    self.assertEqual(command["env"]["RUSTC"], str(self.selected / "rustc"))
                    self.assertEqual(command["env"]["RUSTDOC"], str(self.selected / "rustdoc"))
                    self.assertEqual(command["env"]["RUSTUP_TOOLCHAIN"], "nightly-custom")
                for command in commands:
                    self.assertIsNone(command["env"]["BASH_ENV"])
                    for key in ("PIVAN_WORKSPACE_ROOT", "PIVAN_WORKTREE_ROOT", "PIVAN_REPOSITORIES_ROOT"):
                        self.assertIsNone(command["env"][key])
                    self.assertEqual(command["env"]["PYTHONDONTWRITEBYTECODE"], "1")
                    if command["args"] and command["args"][0] in ("clippy", "build", "test"):
                        self.assertEqual(command["env"]["RUSTC"], "parent compiler")
                        self.assertEqual(command["env"]["RUSTDOC"], "parent docs")
                        self.assertEqual(command["env"]["RUSTUP_TOOLCHAIN"], "parent-stable")
                probe = next(i for i, c in enumerate(commands) if c["args"][:2] == ["rustc", "--offline"])
                heavyweight = next(i for i, c in enumerate(commands) if c["name"] == "npm")
                self.assertLess(probe, heavyweight)
                self.assertEqual(self.env["RUSTC"], "parent compiler")

    def test_prerequisite_failures_are_specific_and_early_for_both_final_profiles(self):
        cases = {
            "missing-toolchain": "Unavailable toolchain/component",
            "missing-rustc": "Unavailable toolchain/component",
            "missing-rustdoc": "Unavailable toolchain/component",
            "broken-cargo": "Selected Cargo invocation failed",
            "broken-rustc": "Selected rustc invocation failed",
            "broken-rustdoc": "Selected rustdoc invocation failed",
            "stable-compiler": "Incompatible compiler",
            "missing-udeps": "Missing cargo-udeps",
            "broken-udeps": "cargo-udeps invocation failed",
        }
        for profile in ("rust", "full"):
            for scenario, message in cases.items():
                with self.subTest(profile=profile, scenario=scenario):
                    output = self.run_ci(profile=profile, scenario=scenario, success=False)
                    self.assertIn(message, output)
                    self.assert_no_heavy_work()
                    if scenario != "missing-udeps":
                        self.assertNotIn("Missing cargo-udeps", output)

    def test_missing_commands_and_nonexecutable_component(self):
        for command in ("rustup", "cargo"):
            with self.subTest(command=command):
                path = self.bin / command
                path.rename(path.with_suffix(".disabled"))
                output = self.run_ci(success=False)
                self.assertIn("Missing required command: " + command, output)
                self.assert_no_heavy_work()
                path.with_suffix(".disabled").rename(path)
        (self.selected / "rustdoc").chmod(0o644)
        self.assertIn("Unavailable rustdoc executable", self.run_ci(success=False))
        self.assert_no_heavy_work()

    def test_wrappers_are_preserved_and_incompatible_wrappers_fail_before_builds(self):
        compatible = self.executable(self.root / "cache wrapper", '#!/bin/bash\nexec "$@"\n')
        self.run_ci(RUSTC_WRAPPER=compatible, RUSTC_WORKSPACE_WRAPPER=compatible)
        (self.root / "commands.jsonl").unlink()
        incompatible = self.executable(self.root / "stable wrapper", '#!/bin/bash\necho "stable rejects -Z" >&2\nexit 1\n')
        output = self.run_ci(success=False, RUSTC_WRAPPER=incompatible)
        self.assertIn("Incompatible compiler/wrapper", output)
        self.assertIn("stable rejects -Z", output)
        self.assert_no_heavy_work()

    def test_full_preflight_precedes_npm_install(self):
        output = self.run_ci(profile="full", success=False, STOP_AT_NPM="1")
        self.assertIn("Rust final prerequisites", output)
        commands = self.commands()
        self.assertEqual(commands[-1]["name"], "npm")
        self.assertEqual(commands[-1]["args"][0], "ci")
        self.assertTrue(any(c["args"][:2] == ["rustc", "--offline"] for c in commands))

    def test_unrelated_profiles_never_probe_nightly(self):
        # Harness/full fast execution can hit platform-specific Bash 3.2 checks
        # on Linux; profile independence must hold even there.
        for profile in ("frontend", "harness", "exempt", "none", "rust", "full"):
            for tier in ("fast", "final"):
                if tier == "final" and profile in ("rust", "full"):
                    continue
                with self.subTest(profile=profile, tier=tier):
                    self.env.update(PROFILE=profile, SCENARIO="missing-toolchain")
                    result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--" + tier],
                                            cwd=self.repo, env=self.env, capture_output=True, text=True)
                    self.assertNotIn("Rust final prerequisites", result.stdout + result.stderr)
                    self.assertFalse(any(c["name"] == "rustup" for c in self.commands()))
                    self.assertFalse(any(c["args"][:1] == ["udeps"] for c in self.commands()))

    def test_real_stage_failure_is_not_mislabeled_or_skipped(self):
        output = self.run_ci(scenario="unused-dependency", success=False)
        self.assertIn("unused dependency fixture failure", output)
        self.assertNotIn("Missing cargo-udeps", output)
        self.assertNotIn("profile passed", output)


if __name__ == "__main__":
    unittest.main()
